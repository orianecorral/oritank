from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from oritank.api import athlete, auth
from oritank.ownership import NotFound


def create_app() -> FastAPI:
    app = FastAPI(title="oritank")
    app.include_router(auth.router)
    app.include_router(athlete.router)

    @app.exception_handler(NotFound)
    def not_found(_request: Request, _exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Not found"}, status_code=404)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_app()
