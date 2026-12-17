"""Exports (#35): spreadsheets built on the server (decision E1).

* ``GET /api/programs/template``: the blank oritank template, an invented example Week.
* ``GET /api/programs/{id}/export``: one of the Athlete's Programs in that template; another
  Athlete's Program is a 404.
* ``GET /api/exports/training``: the Athlete's Journal and Records.

The phone syncs first, then downloads, so the server holds what the phone shows. Nothing is
stored: each file is built for the request.
"""

import re
import unicodedata
import uuid
from urllib.parse import quote

from fastapi import APIRouter, Response
from fastapi.concurrency import run_in_threadpool

from oritank import training_export
from oritank.api.deps import CurrentAthlete, Db
from oritank.db import utcnow
from oritank.programs import exporter

router = APIRouter(tags=["exports"])

_UNSAFE = re.compile(r"[^A-Za-z0-9._ -]+")


def safe_filename(name: str, fallback: str) -> str:
    """A filename for Content-Disposition: no path, no control or quote characters."""
    name = "".join(c for c in name if unicodedata.category(c)[0] != "C")
    name = re.sub(r'[\\/:*?"<>|]+', " ", name)
    name = " ".join(name.split()).strip(" .")[:100]
    return name or fallback


def xlsx(data: bytes, filename: str) -> Response:
    """The file as a download; ``filename*`` carries the UTF-8 name, ``filename`` an ASCII one."""
    stem = filename.removesuffix(".xlsx")
    ascii_name = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode()
    ascii_name = _UNSAFE.sub("", ascii_name).strip() or "oritank"
    disposition = (
        f"attachment; filename=\"{ascii_name}.xlsx\"; filename*=UTF-8''{quote(stem + '.xlsx')}"
    )
    return Response(
        data,
        media_type=exporter.XLSX_TYPE,
        headers={
            "Content-Disposition": disposition,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/programs/template")
def program_template(_athlete: CurrentAthlete) -> Response:
    data = exporter.program_workbook(exporter.blank_template())
    return xlsx(data, "oritank-modele.xlsx")


@router.get("/programs/{row_id}/export")
async def export_program(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    def build() -> tuple[bytes, str]:
        program = exporter.load_program(db, athlete, row_id)
        return exporter.program_workbook(program), program.name

    data, name = await run_in_threadpool(build)
    return xlsx(data, safe_filename(name, "programme") + ".xlsx")


@router.get("/exports/training")
async def export_training(athlete: CurrentAthlete, db: Db) -> Response:
    data = await run_in_threadpool(training_export.training_workbook, db, athlete)
    return xlsx(data, training_export.filename(utcnow()))
