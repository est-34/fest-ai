"""HTTP·공통 DB 헬퍼: 응답 envelope, 키셋 페이지네이션, 멱등성, 감사, 낙관적 잠금."""

import base64
import hashlib
import json
import re
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from fastapi import Request, Response
from pydantic import BaseModel

from app.config import settings
from app.db import jsonb, one, set_clause
from app.errors import AppError, bad_request, conflict, found
from app.schemas import camel

SNAKE_KEY = re.compile(r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$")


class Raw(dict):
    """camelize()가 키를 건드리지 않아야 하는 사용자·자유 키 맵."""


def client_ip(request: Request) -> str:
    if settings.trust_proxy_headers:
        first = request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


def camelize(value: Any) -> Any:
    if isinstance(value, Raw):
        return value
    if isinstance(value, dict):
        return {
            (camel(key) if isinstance(key, str) and SNAKE_KEY.match(key) else key): camelize(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [camelize(item) for item in value]
    return value


def meta(request: Request) -> dict:
    return {
        "requestId": request.state.request_id,
        "serverTime": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }


def success(request: Request, data: Any, *, page: dict | None = None) -> dict:
    response = {"data": camelize(data)}
    if page is not None:
        response["page"] = camelize(page)
    response["meta"] = meta(request)
    return response


def cache_public(response: Response, seconds: int = 30) -> None:
    response.headers["Cache-Control"] = (
        f"public, max-age={seconds}, stale-while-revalidate={seconds}"
    )


def encode_cursor(row: dict, column: str = "created_at") -> str:
    return (
        base64.urlsafe_b64encode(f"{row[column].isoformat()}|{row['id']}".encode())
        .decode()
        .rstrip("=")
    )


def decode_cursor(cursor: str | None) -> tuple[str, str] | None:
    if not cursor:
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        sort_value, _, resource_id = raw.partition("|")
        return datetime.fromisoformat(sort_value).isoformat(), str(uuid.UUID(resource_id))
    except (ValueError, UnicodeDecodeError) as error:
        raise bad_request("INVALID_CURSOR", "커서 값을 확인해 주세요.") from error


def cursor_params(cursor: str | None, limit: int) -> dict:
    after = decode_cursor(cursor)
    return {
        "after_at": after[0] if after else None,
        "after_id": after[1] if after else None,
        "limit": limit + 1,
    }


def paged(rows: list[dict], limit: int, column: str = "created_at") -> tuple[list[dict], dict]:
    has_next = len(rows) > limit
    rows = rows[:limit]
    return rows, {
        "nextCursor": encode_cursor(rows[-1], column) if has_next and rows else None,
        "hasNext": has_next,
        "limit": limit,
    }


def idempotent(
    connection,
    request: Request,
    response: Response,
    *,
    key: str | None,
    scope: str,
    body: Any,
    work: Callable[[], tuple[int, dict]],
) -> dict:
    if not key:
        raise AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key 헤더가 필요합니다.")
    request_hash = hashlib.sha256(
        json.dumps(body, sort_keys=True, default=str, ensure_ascii=False).encode()
    ).hexdigest()
    connection.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"{scope}:{key}",))
    previous = one(
        connection,
        "SELECT * FROM idempotency_records WHERE scope=%s AND key=%s",
        (scope, key),
    )
    if previous:
        if previous["request_hash"] != request_hash:
            raise conflict("IDEMPOTENCY_KEY_REUSED", "같은 키에 다른 요청 본문을 사용할 수 없습니다.")
        response.status_code = previous["response_status"]
        response.headers["Idempotency-Replayed"] = "true"
        return success(request, previous["response_body"])
    status_code, data = work()
    connection.execute(
        """INSERT INTO idempotency_records(scope,key,request_hash,response_status,response_body)
        VALUES(%s,%s,%s,%s,%s)""",
        (scope, key, request_hash, status_code, jsonb(data)),
    )
    response.status_code = status_code
    return success(request, data)


def audit(
    connection,
    *,
    festival_id: str | None,
    actor_id: str | None,
    action: str,
    resource_type: str,
    resource_id: str | None,
    request_id: str,
    before_data: Any = None,
    after_data: Any = None,
) -> None:
    connection.execute(
        """INSERT INTO audit_logs(festival_id,actor_id,action,resource_type,resource_id,before_data,after_data,request_id)
           VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            festival_id,
            actor_id,
            action,
            resource_type,
            resource_id,
            jsonb(before_data) if before_data is not None else None,
            jsonb(after_data) if after_data is not None else None,
            request_id,
        ),
    )


def logged(
    connection,
    request: Request,
    user: dict,
    festival_id: str | None,
    action: str,
    resource_type: str,
    resource_id,
    **data,
) -> None:
    audit(
        connection,
        festival_id=festival_id,
        actor_id=str(user["id"]),
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        request_id=request.state.request_id,
        **data,
    )


def created(
    connection,
    request: Request,
    user: dict,
    festival_id: str | None,
    resource_type: str,
    row: dict,
    after_data: Any = None,
) -> None:
    logged(
        connection,
        request,
        user,
        festival_id,
        "CREATE",
        resource_type,
        str(row["id"]),
        after_data=row if after_data is None else after_data,
    )


def expected_version(if_match: str | None, body_version: int | None) -> int:
    if body_version is not None:
        return body_version
    match = re.search(r"\d+", if_match or "")
    if not match:
        raise bad_request("VERSION_REQUIRED", "If-Match 헤더 또는 version 값이 필요합니다.")
    return int(match.group())


def patch_row(
    connection,
    request: Request,
    user: dict,
    table: str,
    resource_id: str,
    festival_id: str,
    body: BaseModel | dict,
    if_match: str | None = None,
    *,
    required_status: str | None = None,
    conflict_message: str | None = None,
) -> dict:
    values = (
        body
        if isinstance(body, dict)
        else body.model_dump(exclude_none=True, exclude={"version"})
    )
    if not values:
        raise bad_request("VALIDATION_ERROR", "변경할 값이 없습니다.")
    version = expected_version(if_match, getattr(body, "version", None))
    scope_column = "id" if table == "festivals" else "festival_id"
    before = found(
        one(
            connection,
            f"SELECT * FROM {table} WHERE id=%s AND {scope_column}=%s",
            (resource_id, festival_id),
        )
    )
    clause, values_params = set_clause(values)
    params = [*values_params, resource_id, festival_id, version]
    if required_status is not None:
        params.append(required_status)
    status_clause = " AND status=%s" if required_status is not None else ""
    row = one(
        connection,
        f"""UPDATE {table} SET {clause},version=version+1,updated_at=now()
        WHERE id=%s AND {scope_column}=%s AND version=%s{status_clause} RETURNING *""",
        params,
    )
    if not row:
        raise conflict(
            "RESOURCE_VERSION_CONFLICT",
            conflict_message or "다른 사용자가 먼저 수정했습니다. 최신 값을 다시 조회해 주세요.",
        )
    logged(
        connection,
        request,
        user,
        festival_id,
        "UPDATE",
        table.upper(),
        resource_id,
        before_data=before,
        after_data=row,
    )
    return row


def in_festival(connection, table: str, resource_id: str, festival_id: str) -> bool:
    return bool(
        one(
            connection,
            f"SELECT 1 FROM {table} WHERE id=%s AND festival_id=%s",
            (resource_id, festival_id),
        )
    )


def scoped(
    connection,
    table: str,
    resource_id: str,
    festival_id: str,
    message: str = "리소스를 찾을 수 없습니다.",
) -> None:
    if not in_festival(connection, table, resource_id, festival_id):
        raise AppError(404, "RESOURCE_NOT_FOUND", message)


def active_area(connection, area_id: str, festival_id: str):
    return one(
        connection,
        "SELECT 1 FROM festival_areas WHERE id=%s AND festival_id=%s AND status='ACTIVE'",
        (area_id, festival_id),
    )


def archive(
    connection,
    request: Request,
    user: dict,
    table: str,
    resource_id: str,
    festival_id: str,
    if_match: str | None,
    status: str = "ARCHIVED",
) -> Response:
    patch_row(
        connection,
        request,
        user,
        table,
        resource_id,
        festival_id,
        {"status": status},
        if_match,
    )
    return Response(status_code=204)


def deliveries(
    connection,
    festival_id,
    resource_type: str,
    resource_ids: list,
    session_id,
) -> None:
    connection.execute(
        """INSERT INTO notification_deliveries(festival_id,resource_type,resource_id,visitor_session_id)
           SELECT %s,%s,unnest(%s::uuid[]),%s ON CONFLICT DO NOTHING""",
        (
            festival_id,
            resource_type,
            [str(resource_id) for resource_id in resource_ids],
            session_id,
        ),
    )
