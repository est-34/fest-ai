def test_routing_errors_keep_envelope_status_and_allow(client):
    missing = client.get("/api/v1/not-a-resource")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "RESOURCE_NOT_FOUND"
    assert missing.json()["meta"]
    assert missing.headers["cache-control"] == "no-store"
    wrong_method = client.post("/health/live")
    assert wrong_method.status_code == 405
    assert "GET" in wrong_method.headers["allow"]
    assert wrong_method.json()["error"]["code"] == "METHOD_NOT_ALLOWED"


def test_unauthorized_response_advertises_bearer_authentication(client):
    response = client.get("/api/backend/me")
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.headers["cache-control"] == "no-store"


def test_translation_preserves_limits_and_response_shape(client):
    path = "/api/i18n/translate"
    invalid = client.post(path, json={"locale": "invalid", "entries": {}})
    assert invalid.status_code == 400
    assert invalid.json() == {"error": "Invalid locale"}
    oversized = client.post(path, json={"locale": "ko", "entries": {"text": "a" * 2001}})
    assert oversized.status_code == 413
    entries = {"title": "축제"}
    response = client.post(path, json={"locale": "ko", "entries": entries})
    assert response.status_code == 200
    assert response.json() == {"entries": entries, "degraded": False}
