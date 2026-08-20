import json
from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from app.config import settings
from app.errors import bad_request

# prepare_threshold=None: 트랜잭션 모드 pgbouncer 뒤에서 prepared statement 충돌 방지.
pool = ConnectionPool(
    conninfo=settings.database_url,
    min_size=1,
    max_size=10,
    open=False,
    kwargs={"row_factory": dict_row, "prepare_threshold": None},
)


def jsonb(value: Any) -> Jsonb:
    return Jsonb(
        value, dumps=lambda data: json.dumps(data, default=str, ensure_ascii=False)
    )


class DatabaseSession:
    """요청의 트랜잭션. 외부 I/O 동안 커넥션을 반환하고 필요할 때 다시 얻는다."""

    def __init__(self):
        self._connection = None

    def __getattr__(self, name):
        if self._connection is None:
            self._connection = pool.getconn()
        return getattr(self._connection, name)

    def close(self, *, failed=False):
        if self._connection is None:
            return
        connection, self._connection = self._connection, None
        try:
            connection.rollback() if failed else connection.commit()
        finally:
            pool.putconn(connection)

    @contextmanager
    def external_io(self):
        # 호출자는 읽기 스냅샷을 만든 뒤에만 사용한다. 쓰기 업무의 중간 커밋에는 사용하지 않는다.
        self.close()
        yield


def database() -> Generator[DatabaseSession]:
    session = DatabaseSession()
    try:
        yield session
    except BaseException:
        session.close(failed=True)
        raise
    else:
        session.close()


Params = tuple | list | dict


def one(connection: Connection, sql: str, params: Params = ()) -> dict | None:
    return connection.execute(sql, params).fetchone()


def all_rows(connection: Connection, sql: str, params: Params = ()) -> list[dict]:
    return connection.execute(sql, params).fetchall()


def set_clause(values: dict) -> tuple[str, list]:
    """{"name":"봄축제","menu":[...]} -> ("name=%s,menu=%s", ["봄축제", Jsonb([...])])."""
    if not values:
        raise bad_request("VALIDATION_ERROR", "변경할 값이 없습니다.")
    return (
        ",".join(f"{column}=%s" for column in values),
        [
            jsonb(value) if isinstance(value, dict | list) else value
            for value in values.values()
        ],
    )


def safety_facility_order(column: str = "facility_type") -> str:
    keywords = (
        "MEDICAL",
        "SAFETY",
        "FIRST_AID",
        "FIRSTAID",
        "AED",
        "EMERGENCY",
        "SECURITY",
    )
    # psycopg가 %M/%S 등을 플레이스홀더로 오인하지 않도록 %%로 이스케이프한다.
    array = ",".join(f"'%%{keyword}%%'" for keyword in keywords)
    return f"CASE WHEN {column} ILIKE ANY(ARRAY[{array}]) THEN 0 ELSE 1 END"


def keyset(column: str = "created_at", alias: str = "") -> str:
    """`(정렬 컬럼, id)` 키셋 조건. 컬럼·별칭은 상수여야 한다(사용자 입력 금지)."""
    prefix = f"{alias}." if alias else ""
    return (
        f"(%(after_at)s::timestamptz IS NULL OR ({prefix}{column},{prefix}id) < "
        f"(%(after_at)s::timestamptz,%(after_id)s::uuid))"
    )
