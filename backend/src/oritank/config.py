from functools import lru_cache
from typing import Literal

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ORITANK_", env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://postgres@127.0.0.1:5432/oritank"
    session_days: int = 90
    cookie_name: str = "oritank_session"
    cookie_secure: bool = True
    login_max_failures: int = 10
    login_window_minutes: int = 15

    # Password reset e-mails, over any SMTP provider. Without a host, a sender and the app's
    # public address, resets answer 503. The address is a setting because the Host header of
    # a request can be forged, and the link carries the token.
    public_url: str = ""
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = ""
    reset_minutes: int = 30
    reset_max_per_hour: int = 3
    # Every reset request takes at least this long, so sending an e-mail can't be noticed.
    reset_min_seconds: float = 3.0

    # Guests: anyone may try the app on invented data, in an Account of their own that is erased.
    guest_hours: int = 24
    guest_max_live: int = 40
    guest_max_per_hour: int = 20
    # Invitations: the people one owner can bring in, and how long a link works.
    invite_max: int = 10
    invite_days: int = 7

    # The Program's spreadsheet in Google Drive: an OAuth client of type "Web application".
    google_client_id: str = ""
    google_client_secret: str = ""

    # The owner's Garmin key, so that no phone has to hold one. Empty: it is pasted in the app.
    garmin_api_key: SecretStr = SecretStr("")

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
