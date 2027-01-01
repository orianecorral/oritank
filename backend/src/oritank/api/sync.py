"""The pull side of sync: ``GET /api/sync/changes``.

The phone pushes rows through the per-row logging routes (``api/logging.py``) and pulls what
changed elsewhere (another device, the desktop, the server's own fixes such as a merged
Exercise resolved to the kept one) through this route. See ``oritank.changes`` for the cursor.

``SYNCED`` is the registry of pulled tables, parents first. A new synced table joins the pull
with one entry here, ``PulledMixin`` on its model, and ``changes.track_ddl`` in its migration.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel

from oritank.api.cycle import PeriodOut
from oritank.api.deps import CurrentAthlete, Db
from oritank.api.garmin import HealthDayOut, WorkoutHeartOut
from oritank.api.logging import BlockOut, ExerciseNoteOut, SetOut, WeighInOut, WorkoutOut
from oritank.api.programs import (
    AttemptOut,
    DayEntryOut,
    PrescriptionOut,
    ProgramOut,
    ReferenceMaxOut,
    SessionOut,
    WeekOut,
)
from oritank.api.videos import ClipOut, FileOut, ReviewOut
from oritank.changes import BadCursor, changes_page, parse_cursor
from oritank.health.models import HealthDay, Period, WorkoutHeart
from oritank.programs.models import (
    AttemptPlan,
    DayEntry,
    Prescription,
    Program,
    ProgramSession,
    ProgramWeek,
    ReferenceMax,
)
from oritank.videos.models import LiftVideo, RepReview, VideoFile
from oritank.workouts.models import ExerciseNote, WeighIn, Workout, WorkoutBlock, WorkoutSet

router = APIRouter(prefix="/sync", tags=["sync"])

DEFAULT_LIMIT = 1000
MAX_LIMIT = 5000
MAX_CURSOR = 128


@dataclass(frozen=True)
class SyncedTable:
    name: str
    model: Any
    out: type[BaseModel]


SYNCED: list[SyncedTable] = [
    SyncedTable("workouts", Workout, WorkoutOut),
    SyncedTable("workout_blocks", WorkoutBlock, BlockOut),
    SyncedTable("workout_sets", WorkoutSet, SetOut),
    SyncedTable("weigh_ins", WeighIn, WeighInOut),
    # Programs (#33). Appended, not put first: a page cursor names its table by index, so a
    # pull interrupted across this deploy resumes on the same table. The phone has no foreign
    # keys, so the order rows are applied in does not matter there; it pushes parents first.
    SyncedTable("programs", Program, ProgramOut),
    SyncedTable("program_weeks", ProgramWeek, WeekOut),
    SyncedTable("program_sessions", ProgramSession, SessionOut),
    SyncedTable("prescriptions", Prescription, PrescriptionOut),
    SyncedTable("reference_maxes", ReferenceMax, ReferenceMaxOut),
    SyncedTable("attempt_plans", AttemptPlan, AttemptOut),
    # Lift Videos (#40), appended for the same reason. The bytes are not synced: the phone's
    # upload queue sends them straight to the store.
    SyncedTable("video_files", VideoFile, FileOut),
    SyncedTable("lift_videos", LiftVideo, ClipOut),
    SyncedTable("exercise_notes", ExerciseNote, ExerciseNoteOut),
    SyncedTable("day_entries", DayEntry, DayEntryOut),
    # Only the server writes these, from the Athlete's watch: the phone has nothing to push.
    SyncedTable("health_days", HealthDay, HealthDayOut),
    SyncedTable("workout_hearts", WorkoutHeart, WorkoutHeartOut),
    SyncedTable("periods", Period, PeriodOut),
    SyncedTable("rep_reviews", RepReview, ReviewOut),
]


class ChangesOut(BaseModel):
    changes: dict[str, list[dict[str, Any]]]
    cursor: str
    more: bool


def _row(table: SyncedTable, row: Any) -> dict[str, Any]:
    deleted_at: datetime | None = row.deleted_at
    return {**table.out.model_validate(row).model_dump(mode="json"), "deleted_at": deleted_at}


@router.get("/changes")
def changes(
    athlete: CurrentAthlete,
    db: Db,
    cursor: Annotated[str | None, Query(max_length=MAX_CURSOR)] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
) -> ChangesOut:
    """Rows of the signed-in Athlete changed since ``cursor``, tombstones included.

    Without a cursor: every live row. Keep calling with the returned cursor while ``more``.
    """
    try:
        parsed = parse_cursor(cursor, len(SYNCED))
    except BadCursor as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from None
    page = changes_page(db, athlete, [(t.name, t.model) for t in SYNCED], parsed, limit)
    return ChangesOut(
        changes={t.name: [_row(t, r) for r in page.rows[t.name]] for t in SYNCED},
        cursor=page.cursor.encode(),
        more=page.more,
    )
