from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

import oritank.catalog.models  # noqa: F401  (registers the catalog tables)
import oritank.health.models  # noqa: F401
import oritank.programs.models  # noqa: F401
import oritank.videos.models  # noqa: F401
import oritank.workouts.models  # noqa: F401
from oritank.api import (
    athlete,
    auth,
    catalog,
    cycle,
    drive,
    exercises,
    exports,
    garmin,
    hevy_import,
    invitations,
    logging,
    program_import,
    programs,
    sync,
    videos,
)
from oritank.ownership import NotFound

# Everything lives under /api so the built frontend can be served from the same origin
# (no CORS; the SameSite=Lax session cookie just works).
API_PREFIX = "/api"


def create_app() -> FastAPI:
    app = FastAPI(
        title="oritank",
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs",
        redoc_url=None,
    )
    api = APIRouter(prefix=API_PREFIX)
    api.include_router(auth.router)
    api.include_router(invitations.router)
    api.include_router(athlete.router)
    api.include_router(catalog.router)
    api.include_router(logging.router)
    api.include_router(exercises.router)
    api.include_router(sync.router)
    api.include_router(hevy_import.router)
    api.include_router(program_import.router)
    api.include_router(exports.router)  # before programs: /programs/template is no row id
    api.include_router(programs.router)
    api.include_router(garmin.router)
    api.include_router(cycle.router)
    api.include_router(drive.router)
    api.include_router(videos.router)

    @api.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(api)
    app.add_middleware(GZipMiddleware, minimum_size=1000)

    @app.exception_handler(NotFound)
    def not_found(_request: Request, _exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Not found"}, status_code=404)

    @app.exception_handler(RequestValidationError)
    def invalid(_request: Request, exc: RequestValidationError) -> JSONResponse:
        # FastAPI echoes each bad input back; a non-finite number (1e999) cannot be encoded as
        # JSON, which would turn a 422 into a 500. Report where and why, never the input.
        errors = [
            {"loc": list(e.get("loc", ())), "msg": str(e.get("msg", "")), "type": e.get("type")}
            for e in exc.errors()
        ]
        return JSONResponse({"detail": errors}, status_code=422)

    return app


app = create_app()
