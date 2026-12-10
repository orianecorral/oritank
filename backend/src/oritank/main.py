from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse

import oritank.catalog.models  # noqa: F401  (registers the catalog tables)
from oritank.api import athlete, auth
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
    api.include_router(athlete.router)

    @api.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(api)

    @app.exception_handler(NotFound)
    def not_found(_request: Request, _exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Not found"}, status_code=404)

    return app


app = create_app()
