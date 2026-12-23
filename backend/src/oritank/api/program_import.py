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
from oritank.catalog.matcher import Candidate, MatchIndex, MatchResult, match_key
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
            raise _refused(status.HTTP_413_CONTENT_TOO_LARGE, "too_large")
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
    return await run_in_threadpool(read_draft, data, filename, athlete, db)


def read_draft(data: bytes, filename: str, athlete, db) -> dict[str, Any]:
    try:
        draft = importer.read_workbook(data, filename)
    except importer.ImportRefused as exc:
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.code) from None
    catalog = personal.effective_catalog(db, athlete)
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
        "matches": [_result(r) for r in _matches(draft, catalog)],
    }


def _matches(draft: importer.Draft, catalog: list[personal.Effective]) -> list[MatchResult]:
    """The matcher's result per written name, looking at the loads as well.

    Coaches write "Chin-up" for the weighted lift. When the rows carry a load but the name is
    exactly a bodyweight Exercise with a "Weighted …" counterpart, that counterpart is the
    match, since a bodyweight Exercise could not hold the load. A spelling the Athlete has
    confirmed keeps the Exercise they chose.
    """
    index = MatchIndex([e.as_entry() for e in catalog])
    by_id = {str(e.id): e for e in catalog}
    # By full name: "Weighted hyperextension (on stability ball)" is not a hyperextension's twin.
    weighted = {e.row.name.casefold(): e for e in catalog if e.load_kind == "weighted_bodyweight"}
    loaded = {
        r.exercise for w in draft.weeks for s in w.sessions for r in s.rows if (r.load_kg or 0) > 0
    }

    def one(name: str) -> MatchResult:
        result = index.match(name)
        if result.exact is None or name not in loaded:
            return result
        found = by_id[result.exact.exercise_id]
        confirmed = {match_key(a) for a in found.athlete_aliases}
        if found.load_kind != "bodyweight" or match_key(name) in confirmed:
            return result
        twin = weighted.get(f"weighted {found.row.name}".casefold())
        if twin is None:
            return result
        return MatchResult(name, exact=Candidate(str(twin.id), twin.name, 1.0))

    return [one(n) for n in draft.exercise_names()]
