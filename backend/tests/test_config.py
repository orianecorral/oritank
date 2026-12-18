import pytest

from oritank.config import Settings


@pytest.mark.parametrize("scheme", ["postgres", "postgresql", "postgresql+psycopg"])
def test_database_url_always_names_the_psycopg_driver(scheme):
    settings = Settings(database_url=f"{scheme}://u:p@db.example.com/app?sslmode=require")
    assert settings.database_url == "postgresql+psycopg://u:p@db.example.com/app?sslmode=require"
