from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from conftest import database_ready

from app.config import Settings
from scripts import seed


def test_seed_requires_development(monkeypatch):
    monkeypatch.setattr(seed, "settings", Settings(environment="production"))
    with pytest.raises(RuntimeError, match="development"):
        seed.main()


def test_fixture_requires_test_database(monkeypatch):
    connect = MagicMock()
    connect.return_value.__enter__.return_value.info = SimpleNamespace(dbname="festival")
    monkeypatch.setattr("psycopg.connect", connect)
    with pytest.raises(pytest.fail.Exception, match="_test"):
        database_ready()
