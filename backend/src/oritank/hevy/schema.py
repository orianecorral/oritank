"""The file the Hevy import reads: Hevy's public API shape, as the Claude Hevy connector returns it.

Accepted, as UTF-8 JSON:

* ``{"workouts": [Workout, …], "exercise_templates": [Template, …]}`` — one connector page has
  this shape too (``page`` and ``page_count`` are ignored). ``exercise_templates`` is optional;
* ``[Workout, …]``;
* ``[{"workouts": […]}, …]`` — several connector pages saved one after the other.

::

    Workout  = {id, title, description?, start_time, end_time?, exercises: [Exercise]}
    Exercise = {index?, title, notes?, exercise_template_id?, superset_id?, sets: [Set]}
    Set      = {index?, type, weight_kg?, reps?, distance_meters?, duration_seconds?, rpe?}
    Template = {id, type}  (only used to suggest a load kind)

Times carry a UTC offset. Unknown keys are ignored, because Hevy adds fields (``media``,
``created_at``, ``custom_metric``…). Every known key is type-checked, numbers strictly (``true``
is not a weight, ``5.5`` is not a rep count), and every list and string is bounded. A top-level
``routines`` list is counted for the report and never read.
"""

from typing import Annotated, Any

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

MAX_WORKOUTS = 5000
MAX_EXERCISES = 100
MAX_SETS = 200
MAX_TEMPLATES = 5000
MAX_PAGES = 1000
MAX_TITLE = 200
MAX_TEXT = 5000
MAX_ID = 100

Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Count = Annotated[int, Field(strict=True)]
Title = Annotated[str, Field(min_length=1, max_length=MAX_TITLE)]
Text = Annotated[str, Field(max_length=MAX_TEXT)]
Id = Annotated[str, Field(min_length=1, max_length=MAX_ID)]


class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)


class HevySet(_Model):
    index: Count | None = None
    type: Annotated[str, Field(max_length=32)]
    weight_kg: Number | None = None
    reps: Count | None = None
    distance_meters: Number | None = None
    duration_seconds: Number | None = None
    rpe: Number | None = None


class HevyExercise(_Model):
    index: Count | None = None
    title: Title
    notes: Text | None = None
    exercise_template_id: Id | None = None
    superset_id: Count | None = None
    sets: Annotated[list[HevySet], Field(max_length=MAX_SETS)]


class HevyWorkout(_Model):
    id: Id
    title: Title
    description: Text | None = None
    start_time: AwareDatetime
    end_time: AwareDatetime | None = None
    exercises: Annotated[list[HevyExercise], Field(max_length=MAX_EXERCISES)]


class _Template(_Model):
    id: Id
    type: Annotated[str, Field(max_length=64)] | None = None


class _Page(_Model):
    workouts: Annotated[list[HevyWorkout], Field(max_length=MAX_WORKOUTS)]
    exercise_templates: Annotated[list[_Template], Field(max_length=MAX_TEMPLATES)] = []
    routines: Annotated[list[Any], Field(max_length=MAX_WORKOUTS)] = []


class _Pages(_Model):
    pages: Annotated[list[_Page], Field(max_length=MAX_PAGES)]


class _Workouts(_Model):
    workouts: Annotated[list[HevyWorkout], Field(max_length=MAX_WORKOUTS)]


class Export(_Model):
    workouts: list[HevyWorkout]
    templates: dict[str, str | None]  # Hevy template id -> its type
    routines: int


class ExportRefused(ValueError):
    """The file is not a Hevy export this importer reads. ``errors`` say where, never what."""

    def __init__(self, code: str, errors: list[dict[str, Any]] | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.errors = errors or []


def _where(exc: ValidationError, prefix: tuple = ()) -> list[dict[str, Any]]:
    return [
        {"loc": [*prefix, *e["loc"]], "msg": e["msg"], "type": e["type"]}
        for e in exc.errors(include_input=False, include_url=False)[:20]
    ]


def parse_export(data: Any) -> Export:
    """Validate one export, in any of the accepted shapes."""
    try:
        if isinstance(data, dict):
            pages = [_Page.model_validate(data)]
        elif (
            isinstance(data, list)
            and data
            and all(isinstance(item, dict) and "workouts" in item for item in data)
        ):
            pages = _Pages.model_validate({"pages": data}).pages
        elif isinstance(data, list):
            pages = [_Page.model_validate({"workouts": data})]
        else:
            raise ExportRefused("invalid_export", [{"loc": [], "msg": "not a Hevy export"}])
    except ValidationError as exc:
        raise ExportRefused("invalid_export", _where(exc)) from None
    workouts = [w for page in pages for w in page.workouts]
    if len(workouts) > MAX_WORKOUTS:
        raise ExportRefused("invalid_export", [{"loc": ["workouts"], "msg": "too many workouts"}])
    if not workouts:
        raise ExportRefused("no_workouts")
    templates: dict[str, str | None] = {}
    for page in pages:
        for t in page.exercise_templates:
            templates.setdefault(t.id, t.type)
    return Export(
        workouts=workouts,
        templates=templates,
        routines=sum(len(p.routines) for p in pages),
    )
