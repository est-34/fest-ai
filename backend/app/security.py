import hashlib
from typing import Annotated

import jwt
from fastapi import Depends, Path
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import settings
from app.db import DatabaseSession, database, one
from app.errors import forbidden, unauthorized
from app.tokens import hash_token

bearer = HTTPBearer(auto_error=False)


def device_key(user_agent: str, ip: str, secret: str) -> str:
    """기기 버킷 해시(원문 미저장, 운영자 검토용 신호)."""
    raw = f"{user_agent}|{ip}"
    return hashlib.sha256(f"{secret}|{raw}".encode()).hexdigest()[:32]


def current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    connection: Annotated[DatabaseSession, Depends(database)],
) -> dict:
    if not credentials:
        raise unauthorized()
    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.jwt_secret,
            algorithms=["HS256"],
            issuer="festival-dx",
        )
    except jwt.ExpiredSignatureError as error:
        raise unauthorized("TOKEN_EXPIRED", "운영자 토큰이 만료되었습니다.") from error
    except jwt.PyJWTError as error:
        raise unauthorized(message="유효하지 않은 운영자 토큰입니다.") from error
    if payload.get("type") != "access":
        raise unauthorized()
    user = one(
        connection,
        """SELECT u.id,u.email,u.name,m.id AS membership_id,m.organization_id,m.role,m.festival_scope
           FROM users u JOIN memberships m ON m.user_id=u.id
           WHERE u.id=%s AND m.id=%s AND u.status='ACTIVE' AND m.status='ACTIVE'""",
        (payload.get("sub"), payload.get("membershipId")),
    )
    if not user:
        raise unauthorized()
    return user


def roles(*allowed: str):
    def check(user: Annotated[dict, Depends(current_user)]) -> dict:
        if user["role"] not in allowed:
            raise forbidden()
        return user

    return check


def festival_access(
    festival_id: Annotated[str, Path()],
    user: Annotated[dict, Depends(current_user)],
    connection: Annotated[DatabaseSession, Depends(database)],
) -> dict:
    festival = one(
        connection, "SELECT id,organization_id FROM festivals WHERE id=%s", (festival_id,)
    )
    scope = user.get("festival_scope") or []
    if (
        not festival
        or str(festival["organization_id"]) != str(user["organization_id"])
        or (not (user["role"] == "SUPER_ADMIN" or "*" in scope or festival_id in scope))
    ):
        raise forbidden("FESTIVAL_SCOPE_DENIED", "축제 접근 범위가 아닙니다.")
    return festival


def current_visitor(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    connection: Annotated[DatabaseSession, Depends(database)],
) -> dict:
    if not credentials or not credentials.credentials.startswith("vs_"):
        raise unauthorized()
    visitor = one(
        connection,
        """SELECT id,festival_id,language,accessibility_preferences FROM visitor_sessions
           WHERE anonymous_token_hash=%s AND ended_at IS NULL AND expires_at>now()""",
        (hash_token(credentials.credentials),),
    )
    if not visitor:
        raise unauthorized("TOKEN_EXPIRED", "방문 세션이 만료되었거나 유효하지 않습니다.")
    return visitor
