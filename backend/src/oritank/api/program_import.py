"""Program Import (#34): ``POST /api/programs/import`` reads an .xlsx into a draft.

The body is the raw file (no multipart). The route returns the draft, every cell it could not
read as an issue, and the Alias matcher's result for each distinct Exercise name, for the
phone's review screen. It **writes nothing and stores nothing**: the bytes live only in memory
for the request, and the phone creates the Program rows (decision I1) once the Athlete has
reviewed them.
"""

from dataclasses import asdict
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.concurrency import run_in_threadpool

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.exercises import _result
from oritank.catalog import personal
from oritank.catalog.matcher import MatchIndex
from oritank.programs import importer

router = APIRouter(tags=["programs"])

ACCEPTED_TYPES = {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
}


def _refused(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code, {"code": code})


async def _read_capped(request: Request) -> bytes:
    """The body, refused as soon as it passes the cap, whatever Content-Length says."""
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > importer.MAX_UPLOAD_BYTES:
            raise _refused(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "too_large")
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/programs/import")
async def import_program(
    request: Request,
    athlete: CurrentAthlete,
    db: Db,
    filename: Annotated[str, Query(max_length=200)] = "",
) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in ACCEPTED_TYPES:
        raise _refused(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "not_xlsx")
    data = await _read_capped(request)
    # Parsing and matching are CPU and database work: keep them off the event loop.
    return await run_in_threadpool(_draft, data, filename, athlete, db)


def _draft(data: bytes, filename: str, athlete, db) -> dict[str, Any]:
    try:
        draft = importer.read_workbook(data, filename)
    except importer.ImportRefused as exc:
        raise _refused(status.HTTP_422_UNPROCESSABLE_ENTITY, exc.code) from None
    index = MatchIndex(personal.match_entries(db, athlete))
    return {
        "program": {
            "name": draft.name,
            "note": draft.note,
            "competition_name": draft.competition_name,
            "competition_date": draft.competition_date,
        },
        "weeks": [asdict(w) for w in draft.weeks],
        "attempts": [asdict(a) for a in draft.attempts],
        "issues": [asdict(i) for i in draft.issues],
        "matches": [_result(index.match(n)) for n in draft.exercise_names()],
    }
