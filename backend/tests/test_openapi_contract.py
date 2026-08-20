"""OpenAPI 스키마 및 기본 Swagger UI `/docs` 검증(무DB)."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from voice.server import app as voice_app


@pytest.mark.parametrize("application", [app, voice_app], ids=["festival", "voice"])
def test_fastapi_serves_openapi_docs(application):
    client = TestClient(application)
    docs = client.get("/docs")
    assert docs.status_code == 200
    assert "swagger-ui" in docs.text.lower()
    assert "/openapi.json" in docs.text
    assert client.get("/openapi.json").status_code == 200


def test_openapi_schema_is_deterministic_without_database():
    first = json.dumps(app.openapi(), sort_keys=True)
    second = json.dumps(app.openapi(), sort_keys=True)
    assert first == second

    spec = json.loads(first)
    assert spec["openapi"].startswith("3.1")
    assert spec["info"]["title"] == "지역축제 DX API"
    for required_path in (
        "/health/live",
        "/health/ready",
        "/api/v1/auth/login",
        "/api/v1/auth/refresh",
        "/api/v1/auth/logout",
        "/api/v1/me",
        "/api/v1/admin/festivals",
    ):
        assert required_path in spec["paths"], required_path
