from sqlalchemy import Select, or_, select

from oritank.catalog.models import Exercise
from oritank.models import Athlete


def visible_exercises(athlete: Athlete) -> Select:
    """The shared catalog plus the Athlete's own Exercises, without hidden or deleted rows."""
    return select(Exercise).where(
        or_(Exercise.athlete_id.is_(None), Exercise.athlete_id == athlete.id),
        Exercise.hidden.is_(False),
        Exercise.deleted_at.is_(None),
    )
