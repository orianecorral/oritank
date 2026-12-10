from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ORITANK_", env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://postgres@127.0.0.1:5432/oritank"
    session_days: int = 90
    cookie_name: str = "oritank_session"
    cookie_secure: bool = True
    login_max_failures: int = 10
    login_window_minutes: int = 15


@lru_cache
def get_settings() -> Settings:
    return Settings()
