"""Program Import safety (#34): what is refused before an XML parser ever reads the file."""

import io
import zipfile

import openpyxl.xml
import pytest

from oritank.programs import importer
from oritank.programs.importer import ImportRefused, check_archive, read_workbook
from tests.import_fixtures import WEEK_HEADER, template_workbook, workbook

SHEET = "xl/worksheets/sheet1.xml"


def rezip(
    data: bytes, replace: dict[str, bytes] | None = None, add=(), method=zipfile.ZIP_DEFLATED
):
    """Copy an .xlsx, replacing or adding members."""
    replace = replace or {}
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as src, zipfile.ZipFile(out, "w", method) as dst:
        for info in src.infolist():
            dst.writestr(info.filename, replace.get(info.filename, src.read(info)))
        for name, body in add:
            dst.writestr(name, body)
    return out.getvalue()


def refused(data: bytes) -> str:
    with pytest.raises(ImportRefused) as exc:
        read_workbook(data, "x.xlsx")
    return exc.value.code


def small() -> bytes:
    return workbook(("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]))


def test_openpyxl_parses_with_defusedxml():
    assert openpyxl.xml.DEFUSEDXML is True


def test_a_plain_template_passes_the_check():
    check_archive(template_workbook())


def test_upload_over_the_cap_is_refused():
    assert refused(b"PK" + b"\0" * importer.MAX_UPLOAD_BYTES) == "too_large"


def test_a_zip_that_is_not_a_workbook_is_refused():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("hello.txt", "hi")
    assert refused(out.getvalue()) == "not_xlsx"


def test_a_zip_bomb_member_is_refused():
    bomb = rezip(small(), add=[("xl/media/zero.bin", b"\0" * (5 * 1024 * 1024))])
    assert len(bomb) < importer.MAX_UPLOAD_BYTES
    assert refused(bomb) == "too_large"


def test_too_much_uncompressed_data_is_refused(monkeypatch):
    monkeypatch.setattr(importer, "MAX_UNCOMPRESSED", 10_000)
    assert refused(rezip(small(), add=[("xl/media/a.bin", b"x" * 20_000)])) == "too_large"


def test_too_many_members_are_refused(monkeypatch):
    monkeypatch.setattr(importer, "MAX_MEMBERS", 10)
    extra = [(f"xl/media/{i}.bin", b"x") for i in range(10)]
    assert refused(rezip(small(), add=extra)) == "too_large"


@pytest.mark.parametrize(
    "prolog",
    [
        b'<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>',
        b'<!DOCTYPE x SYSTEM "file:///etc/passwd">',
        b"<!doctype x>",
    ],
)
def test_entity_and_doctype_declarations_are_refused(prolog):
    data = small()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        sheet = z.read(SHEET)
    assert refused(rezip(data, {SHEET: prolog + sheet})) == "xml_entities"


def test_an_entity_in_the_shared_strings_is_refused():
    data = rezip(small(), add=[("xl/sharedStrings.xml", b'<!ENTITY a "b"><sst/>')])
    assert refused(data) == "xml_entities"


def test_a_corrupt_member_is_refused():
    data = rezip(small(), method=zipfile.ZIP_STORED)
    start = data.index(b"<sheetData>")
    corrupt = data[:start] + b"<sheetDatb>" + data[start + 11 :]
    assert refused(corrupt) == "not_xlsx"


def test_an_encrypted_member_is_refused():
    data = bytearray(small())
    central = data.index(b"PK\x01\x02")
    data[central + 8] |= 0x1  # general purpose flag: encrypted
    assert refused(bytes(data)) == "not_xlsx"


def test_a_workbook_openpyxl_cannot_read_is_refused():
    assert refused(rezip(small(), {"xl/workbook.xml": b"<workbook>"})) == "not_xlsx"


def test_a_sheet_openpyxl_cannot_read_is_refused():
    assert refused(rezip(small(), {SHEET: b"<worksheet><sheetData><row r='x'>"})) == "not_xlsx"


def test_too_many_sheets_are_refused(monkeypatch):
    monkeypatch.setattr(importer, "MAX_SHEETS", 2)
    assert refused(workbook(("a", [["x"]]), ("b", [["x"]]), ("c", [["x"]]))) == "too_large"


def test_too_many_rows_are_refused(monkeypatch):
    monkeypatch.setattr(importer, "MAX_ROWS", 3)
    rows = [WEEK_HEADER] + [[1, "Jour 1", None, "Squat", "3 x 5"]] * 3
    assert refused(workbook(("Semaine 1", rows))) == "too_large"


def test_columns_past_the_cap_are_not_read(monkeypatch):
    monkeypatch.setattr(importer, "MAX_COLS", 7)
    row = [1, "Jour 1", None, "Squat", "3 x 5", None, None, "far away"]
    draft = read_workbook(workbook(("Semaine 1", [WEEK_HEADER, row])), "x.xlsx")
    assert draft.issues == []


@pytest.mark.parametrize("encoding", ["utf-16", "utf-16-le", "utf-16-be", "utf-32"])
def test_a_declaration_hidden_in_a_wide_encoding_is_refused(encoding):
    """The byte search for declarations only reads UTF-8, so a wide part is refused outright
    (Excel never writes one)."""
    part = f'<?xml version="1.0" encoding="{encoding}"?><!DOCTYPE x [<!ENTITY a "b">]><sst/>'
    data = rezip(small(), add=[("xl/sharedStrings.xml", part.encode(encoding))])
    assert refused(data) == "not_xlsx"
