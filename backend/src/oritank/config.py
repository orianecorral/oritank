from functools import lru_cache
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ORITANK_", env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://postgres@127.0.0.1:5432/oritank"
    session_days: int = 90
    cookie_name: str = "oritank_session"
    cookie_secure: bool = True
    login_max_failures: int = 10
    login_window_minutes: int = 15

    # Lift Videos (#40). "local" keeps files on disk behind /api/video-blobs (dev and tests);
    # "s3" is any S3-compatible private bucket (Cloudflare R2 in production). Keys and secrets
    # come only from the environment.
    video_storage: Literal["local", "s3"] = "local"
    video_local_dir: str = ".videos"
    # Signs the local store's links. Empty: a random key per process (links die on restart).
    video_signing_key: str = ""
    video_view_seconds: int = 600
    video_upload_seconds: int = 3600
    s3_endpoint_url: str = ""
    s3_bucket: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_region: str = "auto"

    @field_validator("database_url")
    @classmethod
    def _use_psycopg(cls, url: str) -> str:
        """Neon and others hand out ``postgresql://`` links; SQLAlchemy needs the driver named."""
        for scheme in ("postgresql://", "postgres://"):
            if url.startswith(scheme):
                return "postgresql+psycopg://" + url.removeprefix(scheme)
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
