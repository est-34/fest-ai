from concurrent.futures import ThreadPoolExecutor


def test_rate_limit_is_atomic_across_processes(client, alan):
    alan.client.headers["X-Forwarded-For"] = client.headers["X-Forwarded-For"]

    def request(i):
        api = client if i % 2 else alan.client
        prefix = "v1" if i % 2 else "backend"
        return api.post(f"/api/{prefix}/auth/login", json={}).status_code

    with ThreadPoolExecutor(max_workers=8) as executor:
        results = list(executor.map(request, range(16)))
    assert results.count(400) == 10
    assert results.count(429) == 6


def test_alan_lock_excludes_other_processes_and_releases(alan, visitor, connection):
    client = alan.client
    conversation = client.post("/api/v1/visitor/ai/conversations", headers=visitor, json={}).json()[
        "data"
    ]

    def ask():
        return client.post(
            f"/api/v1/visitor/ai/conversations/{conversation['id']}/messages",
            headers=visitor,
            json={"message": "근거없는질문"},
        ).json()["data"]

    with connection.transaction():
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('alan:local-test',0))")
        assert not ask()["externalAiUsed"]
        assert not alan.prompts
    assert ask()["externalAiUsed"]


def test_visitor_ai_returns_business_connection_before_external_call(alan, visitor, connection):
    client = alan.client

    conversation = client.post(
        "/api/v1/visitor/ai/conversations", headers=visitor, json={"language": "ko"}
    ).json()["data"]
    seen = []

    def answer(*_):
        seen.append(
            connection.execute("""SELECT count(*) AS busy FROM pg_stat_activity
            WHERE datname=current_database() AND state='idle in transaction'
              AND application_name='festai-api'""").fetchone()["busy"]
        )
        return "안내데스크로 와 주세요."

    alan.answer = answer
    response = client.post(
        f"/api/v1/visitor/ai/conversations/{conversation['id']}/messages",
        headers=visitor,
        json={"message": "어디로 가야 하나요?"},
    )
    assert response.status_code == 200, response.text
    assert seen == [0]


def test_visitor_session_is_rechecked_after_external_call(alan, visitor, connection):
    client = alan.client

    conversation = client.post(
        "/api/v1/visitor/ai/conversations", headers=visitor, json={"language": "ko"}
    ).json()["data"]

    def answer(*_):
        connection.execute(
            "UPDATE visitor_sessions SET ended_at=now() WHERE id=(SELECT visitor_session_id FROM ai_conversations WHERE id=%s)",
            (conversation["id"],),
        )
        return "뒤늦게 도착한 응답"

    alan.answer = answer
    response = client.post(
        f"/api/v1/visitor/ai/conversations/{conversation['id']}/messages",
        headers=visitor,
        json={"message": "안내해 주세요"},
    )
    assert response.status_code == 401
    assert (
        connection.execute(
            "SELECT 1 FROM ai_messages WHERE conversation_id=%s", (conversation["id"],)
        ).fetchone()
        is None
    )


def test_booking_capacity_and_idempotency_across_both_urls(
    client, festival, connection, session_id, unique
):
    connection.execute("UPDATE program_sessions SET capacity=1 WHERE id=%s", (session_id,))
    credentials = [
        client.post(
            f"/api/backend/public/festivals/{festival['code']}/visitor-sessions", json={}
        ).json()["data"]["sessionToken"]
        for _ in range(2)
    ]
    keys = [unique("same"), unique("other")]

    def book(index):
        prefix = "v1" if index < 2 else "backend"
        visitor = index % 2
        return client.post(
            f"/api/{prefix}/visitor/program-sessions/{session_id}/bookings",
            headers={
                "Authorization": f"Bearer {credentials[visitor]}",
                "Idempotency-Key": keys[visitor],
            },
            json={"partySize": 1},
        )

    with ThreadPoolExecutor(max_workers=4) as executor:
        responses = list(executor.map(book, range(4)))
    assert all(response.status_code == 201 for response in responses)
    assert (
        sum(response.headers.get("Idempotency-Replayed") == "true" for response in responses) == 2
    )
    bookings = {r.json()["data"]["id"]: r.json()["data"]["status"] for r in responses}
    assert sorted(bookings.values()) == ["CONFIRMED", "WAITING"]
