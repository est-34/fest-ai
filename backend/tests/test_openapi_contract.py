import json


def test_next_serves_openapi_docs(client):
    docs = client.get("/docs")
    assert docs.status_code == 200
    assert "@scalar/api-reference@1.89.0" in docs.text
    assert "Scalar.createApiReference" in docs.text
    assert "/openapi.json" in docs.text
    assert client.get("/openapi.json").status_code == 200


def test_openapi_schema_is_deterministic(client):
    first = json.dumps(client.get("/openapi.json").json(), sort_keys=True)
    second = json.dumps(client.get("/openapi.json").json(), sort_keys=True)
    assert first == second

    spec = json.loads(first)
    assert spec["openapi"].startswith("3.1")
    assert spec["info"]["title"] == "지역축제 DX API"
    assert "/api/v1/visitor/kiosk-assist-events" not in spec["paths"]
    assert "/api/v1/admin/festivals/{festival_id}/kiosk-camera" not in spec["paths"]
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
