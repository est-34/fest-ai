"""API 테스트용 DB 픽스처.

DATABASE_URL이 가리키는 DB에 마이그레이션과 데모 시드를 한 번 적용한다.
DB가 없으면 테스트를 건너뛴다(도메인 테스트는 DB 없이도 돈다).
"""

import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx
import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[1]
TEST_SECRET = secrets.token_hex(32)


def database_ready() -> bool:
    from app.config import settings

    try:
        with psycopg.connect(settings.database_url, connect_timeout=3) as db:
            if not db.info.dbname.endswith("_test"):
                pytest.fail("마이그레이션과 시드는 _test로 끝나는 전용 DB에서만 실행합니다.")
            return True
    except psycopg.Error:
        return False


@contextmanager
def next_server(**overrides):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {
        **os.environ,
        "TRUST_PROXY_HEADERS": "true",
        "ENABLE_EXTERNAL_AI": "false",
        "ENVIRONMENT": "production",
        "JWT_SECRET": TEST_SECRET,
        "NEXT_TELEMETRY_DISABLED": "1",
        **overrides,
    }
    with (
        subprocess.Popen(
            [
                "node",
                "node_modules/next/dist/bin/next",
                "start",
                "-H",
                "127.0.0.1",
                "-p",
                str(port),
            ],
            cwd=ROOT.parent / "frontend",
            env=env,
        ) as server,
        httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=15, trust_env=False) as api,
    ):
        try:
            for _ in range(100):
                if server.poll() is not None:
                    pytest.fail("Next.js 시작 실패. 먼저 mise run build를 실행하세요.")
                try:
                    api.get("/health/ready").raise_for_status()
                    break
                except httpx.ConnectError:
                    time.sleep(0.1)
            else:
                pytest.fail("Next.js 준비 시간 초과")
            yield api
        finally:
            server.terminate()


def run_worker(*args: str) -> str:
    """통합 Node.js 워커(frontend/src/server/worker.mjs)를 실행한다."""
    result = subprocess.run(
        ["node", "src/server/worker.mjs", *args],
        cwd=ROOT.parent / "frontend",
        env={**os.environ, "ENVIRONMENT": "production", "JWT_SECRET": TEST_SECRET},
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


@pytest.fixture(scope="session")
def client():
    if not database_ready():
        pytest.skip("DATABASE_URL로 접속할 수 있는 PostgreSQL이 필요합니다 (docker compose up -d).")
    # 스크립트를 파일 경로로 돌리면 sys.path에 scripts/만 들어가 app을 못 찾는다.
    env = {**os.environ, "PYTHONPATH": str(ROOT)}
    for script in ("scripts/migrate.py", "scripts/seed.py"):
        subprocess.run([sys.executable, script], cwd=ROOT, env=env, check=True, capture_output=True)

    with next_server() as api:
        yield api


@pytest.fixture(autouse=True)
def isolate_client(request):
    if "client" in request.fixturenames:
        request.getfixturevalue("client").headers["X-Forwarded-For"] = str(uuid.uuid4())


@pytest.fixture(scope="session")
def alan_server(client):
    class Handler(BaseHTTPRequestHandler):
        def do_DELETE(self):
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            prompt = parse_qs(urlsplit(self.path).query)["content"][0]
            self.server.prompts.append(prompt)
            answer = self.server.answer(prompt)
            self.send_response(200 if answer else 414)
            self.end_headers()
            self.wfile.write(json.dumps({"answer": answer}).encode())

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as mock:
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        try:
            with next_server(
                ENABLE_EXTERNAL_AI="true",
                ALAN_CLIENT_ID="local-test",
                ALAN_QUESTION_URL=f"http://127.0.0.1:{mock.server_port}/question",
                ALAN_LOCK_WAIT_SECONDS="0.15",
                BRIEFING_CACHE_SECONDS="0",
            ) as api:
                yield mock, api
        finally:
            mock.shutdown()


@pytest.fixture
def alan(alan_server):
    mock, api = alan_server
    mock.prompts = []
    mock.answer = lambda _: "테스트 응답"
    api.headers["X-Forwarded-For"] = str(uuid.uuid4())
    mock.client = api
    return mock


@pytest.fixture(scope="session")
def connection(client):
    """테스트가 직접 만드는 데이터는 즉시 커밋되어야 API 요청에서 보인다."""
    from app.config import settings

    with psycopg.connect(
        settings.database_url, row_factory=psycopg.rows.dict_row, autocommit=True
    ) as connection:
        yield connection


@pytest.fixture(scope="session")
def festival(connection):
    return connection.execute("SELECT id,code FROM festivals WHERE code='EST34-2026'").fetchone()


# 로그인은 IP당 분당 10회로 제한된다. 테스트가 계정마다 새로 로그인하면 스위트가
# 커질수록 429로 무너지므로, 계정별 토큰을 세션 동안 한 번만 받아 재사용한다.
_TOKENS: dict[str, dict] = {}


def tokens_for(client, email: str) -> dict:
    if email not in _TOKENS:
        response = client.post(
            "/api/v1/auth/login", json={"email": email, "password": "ChangeMe123!"}
        )
        assert response.status_code == 200, response.text
        _TOKENS[email] = response.json()["data"]
    return _TOKENS[email]


def token_for(client, email: str) -> str:
    return tokens_for(client, email)["accessToken"]


def headers_for(client, email: str) -> dict:
    return {"Authorization": f"Bearer {token_for(client, email)}"}


@pytest.fixture(scope="session")
def manager(client):
    return headers_for(client, "manager@example.com")


@pytest.fixture(scope="session")
def reviewer(client):
    return headers_for(client, "reviewer@example.com")


@pytest.fixture(scope="session")
def operator(client):
    return headers_for(client, "operator@example.com")


@pytest.fixture(scope="session")
def admin(client):
    return headers_for(client, "admin@example.com")


@pytest.fixture(scope="session")
def merchant(client):
    return headers_for(client, "merchant@example.com")


@pytest.fixture
def visitor(client, festival):
    """축제마다 새 익명 방문 세션을 연다."""
    response = client.post(
        f"/api/v1/public/festivals/{festival['code']}/visitor-sessions",
        json={"language": "ko", "consents": {"privacy": True}},
    )
    assert response.status_code in (200, 201), response.text
    return {"Authorization": f"Bearer {response.json()['data']['sessionToken']}"}


@pytest.fixture
def unique():
    return lambda prefix: f"{prefix}-{uuid.uuid4().hex[:8]}"


@pytest.fixture
def session_id(connection, festival):
    """예약 가능한 회차를 매번 새로 만든다(정원 넉넉히)."""
    program = connection.execute(
        "SELECT id FROM programs WHERE festival_id=%s LIMIT 1", (festival["id"],)
    ).fetchone()
    area = connection.execute(
        "SELECT id FROM festival_areas WHERE festival_id=%s LIMIT 1", (festival["id"],)
    ).fetchone()
    row = connection.execute(
        """INSERT INTO program_sessions(festival_id,program_id,area_id,starts_at,ends_at,capacity)
        VALUES(%s,%s,%s,now()+interval '1 hour',now()+interval '2 hours',50) RETURNING id""",
        (festival["id"], program["id"], area["id"]),
    ).fetchone()
    return str(row["id"])
