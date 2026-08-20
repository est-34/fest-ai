from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Request, Response

from app import tokens
from app.config import settings
from app.db import jsonb, one
from app.deps import Db, User
from app.errors import AppError, bad_request, conflict, unauthorized
from app.http import audit, logged, success
from app.schemas import (
    LoginIn,
    MerchantInviteAcceptIn,
    MerchantInviteLookupIn,
    PasswordChangeIn,
    TokenIn,
)

INVITATION_SQL = "SELECT mi.*,fb.festival_id,fb.owner_membership_id,b.name AS business_name,f.name AS festival_name,\n        f.organization_id FROM merchant_invitations mi\n    JOIN festival_businesses fb ON fb.id=mi.festival_business_id JOIN businesses b ON b.id=fb.business_id\n    JOIN festivals f ON f.id=fb.festival_id WHERE mi.token_hash=%s"


def revoke_refresh_tokens(connection, params=()):
    return connection.execute(
        "UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=%s AND revoked_at IS NULL", params
    )


def issue_refresh_token(connection, user_id) -> str:
    token = tokens.random_token("rt")
    connection.execute(
        "INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES(%s,%s,%s)",
        (
            user_id,
            tokens.hash_token(token),
            datetime.now(UTC) + timedelta(days=settings.refresh_token_days),
        ),
    )
    return token


def lock_state(connection, email: str) -> dict | None:
    return one(
        connection, "SELECT failures,locked_until FROM login_attempts WHERE email=%s", (email,)
    )


def record_failure(connection, email: str) -> None:
    """실패를 세고 한도를 넘으면 잠근다. IP 레이트 리밋만으로는 분산된 자격증명 대입을 못 막는다.

    잠금 창이 지난 행은 먼저 0으로 되돌린다. 안 그러면 failures가 한도 위에 그대로 머물러
    이후 실패 한 번마다 잠금이 새로 걸리는데, 잠긴 동안은 비밀번호 검증 전에 429로 끊기므로
    정상 사용자가 잠금을 풀 방법이 없다 — 공격자가 잠금 시간마다 한 번씩만 틀려도 계정이
    영구히 잠긴다. (같은 UPDATE 안에서는 새 failures 값을 locked_until이 참조할 수 없어
    CASE를 두 번 쓰는 대신 문장을 나눈다.)
    """
    connection.execute(
        "UPDATE login_attempts SET failures=0,locked_until=NULL WHERE email=%s AND locked_until<now()",
        (email,),
    )
    connection.execute(
        "INSERT INTO login_attempts(email,failures) VALUES(%(email)s,1)\n           ON CONFLICT(email) DO UPDATE SET\n             failures=login_attempts.failures+1,\n             locked_until=CASE WHEN login_attempts.failures+1>=%(max_failures)s\n                               THEN now()+make_interval(mins => %(lock_minutes)s) END,\n             updated_at=now()",
        {
            "email": email,
            "max_failures": settings.login_max_failures,
            "lock_minutes": settings.login_lock_minutes,
        },
    )
    connection.commit()


def valid_invitation(connection, token: str, *, lock: bool = False) -> dict:
    """유효한 초대만 통과시킨다. 만료·회수·이미 수락된 링크는 모두 같은 오류로 막는다."""
    row = one(
        connection,
        INVITATION_SQL + (" FOR UPDATE OF mi" if lock else ""),
        (tokens.hash_token(token),),
    )
    if not row or row["status"] != "PENDING" or row["expires_at"] <= datetime.now(UTC):
        raise AppError(
            410,
            "INVITATION_INVALID",
            "초대 링크가 만료되었거나 사용할 수 없습니다. 운영자에게 재발급을 요청해 주세요.",
        )
    return row


router = APIRouter(tags=["auth"])


@router.post("/auth/login")
def login(body: LoginIn, request: Request, connection: Db, response: Response):
    email = str(body.email).lower()
    locked = lock_state(connection, email)
    if locked and locked["locked_until"] and (locked["locked_until"] > datetime.now(UTC)):
        raise AppError(
            429,
            "ACCOUNT_LOCKED",
            "로그인 시도가 많아 잠시 잠겼습니다. 잠시 후 다시 시도해 주세요.",
            retryable=True,
        )
    row = one(
        connection,
        "SELECT u.*,m.id AS membership_id,m.organization_id,m.role,m.festival_scope\n           FROM users u JOIN memberships m ON m.user_id=u.id\n           WHERE lower(u.email)=lower(%s) AND u.status='ACTIVE' AND m.status='ACTIVE'\n           ORDER BY m.created_at LIMIT 1",
        (email,),
    )
    if (
        not tokens.verify_password(
            body.password, row["password_hash"] if row else tokens.DUMMY_PASSWORD_HASH
        )
        or not row
    ):
        record_failure(connection, email)
        raise unauthorized(message="이메일 또는 비밀번호가 올바르지 않습니다.")
    connection.execute("DELETE FROM login_attempts WHERE email=%s", (email,))
    refresh = issue_refresh_token(connection, row["id"])
    audit(
        connection,
        festival_id=None,
        actor_id=str(row["id"]),
        action="LOGIN",
        resource_type="USER",
        resource_id=str(row["id"]),
        request_id=request.state.request_id,
    )
    return success(
        request,
        {
            "accessToken": tokens.access_token(str(row["id"]), str(row["membership_id"])),
            "refreshToken": refresh,
            "tokenType": "Bearer",
            "user": {
                "id": row["id"],
                "email": row["email"],
                "name": row["name"],
                "role": row["role"],
            },
        },
    )


@router.post("/auth/refresh")
def refresh(body: TokenIn, request: Request, connection: Db, response: Response):
    token_hash = tokens.hash_token(body.refresh_token)
    row = one(
        connection,
        "SELECT rt.id AS refresh_id,u.*,m.id AS membership_id,m.organization_id,m.role,m.festival_scope\n           FROM refresh_tokens rt JOIN users u ON u.id=rt.user_id JOIN memberships m ON m.user_id=u.id\n           WHERE rt.token_hash=%s AND rt.revoked_at IS NULL AND rt.expires_at>now()\n             AND u.status='ACTIVE' AND m.status='ACTIVE' ORDER BY m.created_at LIMIT 1",
        (token_hash,),
    )
    if not row:
        reused = one(
            connection,
            "SELECT user_id FROM refresh_tokens\n            WHERE token_hash=%s AND revoked_at IS NOT NULL",
            (token_hash,),
        )
        if reused:
            revoke_refresh_tokens(connection, (reused["user_id"],))
            audit(
                connection,
                festival_id=None,
                actor_id=str(reused["user_id"]),
                action="REFRESH_TOKEN_REUSE",
                resource_type="USER",
                resource_id=str(reused["user_id"]),
                request_id=request.state.request_id,
            )
            connection.commit()
        raise unauthorized("TOKEN_EXPIRED", "리프레시 토큰이 만료되었거나 폐기되었습니다.")
    connection.execute(
        "UPDATE refresh_tokens SET revoked_at=now() WHERE id=%s", (row["refresh_id"],)
    )
    return success(
        request,
        {
            "accessToken": tokens.access_token(str(row["id"]), str(row["membership_id"])),
            "refreshToken": issue_refresh_token(connection, row["id"]),
            "tokenType": "Bearer",
        },
    )


@router.post("/auth/logout", status_code=204)
def logout(body: TokenIn, connection: Db, request: Request, response: Response) -> Response:
    connection.execute(
        "UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=%s AND revoked_at IS NULL",
        (tokens.hash_token(body.refresh_token),),
    )
    return Response(status_code=204)


@router.post("/auth/merchant-invitations/lookup")
def lookup_invitation(
    body: MerchantInviteLookupIn, request: Request, connection: Db, response: Response
):
    """수락 화면이 어떤 업체·이메일의 초대인지 보여주기 위한 조회.

    토큰은 본문으로 받는다 — 쿼리스트링에 실으면 접속 로그·리퍼러에 그대로 남는다.
    """
    row = valid_invitation(connection, body.token)
    return success(
        request,
        {
            "email": row["email"],
            "businessName": row["business_name"],
            "festivalName": row["festival_name"],
            "expiresAt": row["expires_at"],
            "hasAccount": bool(
                one(connection, "SELECT 1 FROM users WHERE lower(email)=lower(%s)", (row["email"],))
            ),
        },
    )


@router.post("/auth/merchant-invitations/accept")
def accept_invitation(
    body: MerchantInviteAcceptIn, request: Request, connection: Db, response: Response
):
    """초대 수락 = 상인 계정 발급과 업체 연결.

    이미 다른 업체로 계정을 받은 상인은 같은 소속을 재사용하고 축제 범위와 업체 연결만
    늘린다(비밀번호를 다시 받지 않는다). 새 계정일 때만 비밀번호가 필요하다.
    """
    invitation = valid_invitation(connection, body.token, lock=True)
    account = one(
        connection,
        "SELECT id,email,name,status FROM users WHERE lower(email)=lower(%s)",
        (invitation["email"],),
    )
    membership = (
        one(
            connection,
            "SELECT id,festival_scope FROM memberships WHERE user_id=%s AND organization_id=%s\n        AND role='MERCHANT' AND status='ACTIVE'",
            (account["id"], invitation["organization_id"]),
        )
        if account
        else None
    )
    if account and (not membership):
        raise conflict(
            "EMAIL_ALREADY_REGISTERED",
            "이미 다른 용도로 등록된 이메일입니다. 운영자에게 다른 이메일로 재발급을 요청해 주세요.",
        )
    if not account:
        if not body.password:
            raise bad_request("PASSWORD_REQUIRED", "새 계정에는 비밀번호가 필요합니다.")
        account = one(
            connection,
            "INSERT INTO users(email,password_hash,name) VALUES(%s,%s,%s) RETURNING id,email,name",
            (
                invitation["email"],
                tokens.hash_password(body.password),
                body.name or invitation["email"].split("@")[0],
            ),
        )
        membership = one(
            connection,
            "INSERT INTO memberships(organization_id,user_id,role,festival_scope)\n            VALUES(%s,%s,'MERCHANT',%s) RETURNING id,festival_scope",
            (invitation["organization_id"], account["id"], jsonb([str(invitation["festival_id"])])),
        )
    else:
        scope = sorted({*(membership["festival_scope"] or []), str(invitation["festival_id"])})
        connection.execute(
            "UPDATE memberships SET festival_scope=%s WHERE id=%s", (jsonb(scope), membership["id"])
        )
    connection.execute(
        "UPDATE festival_businesses SET owner_membership_id=%s,updated_at=now() WHERE id=%s",
        (membership["id"], invitation["festival_business_id"]),
    )
    connection.execute(
        "UPDATE merchant_invitations SET status='ACCEPTED',membership_id=%s,accepted_at=now() WHERE id=%s",
        (membership["id"], invitation["id"]),
    )
    audit(
        connection,
        festival_id=str(invitation["festival_id"]),
        actor_id=str(account["id"]),
        action="ACCEPT_INVITATION",
        resource_type="MERCHANT_ACCOUNT",
        resource_id=str(membership["id"]),
        after_data={
            "businessId": str(invitation["festival_business_id"]),
            "email": invitation["email"],
        },
        request_id=request.state.request_id,
    )
    return success(
        request,
        {
            "accessToken": tokens.access_token(str(account["id"]), str(membership["id"])),
            "refreshToken": issue_refresh_token(connection, account["id"]),
            "tokenType": "Bearer",
            "user": {
                "id": account["id"],
                "email": account["email"],
                "name": account["name"],
                "role": "MERCHANT",
            },
            "businessName": invitation["business_name"],
        },
    )


@router.get("/me")
def me(request: Request, user: User, response: Response):
    return success(
        request,
        {
            "id": user["id"],
            "email": user["email"],
            "name": user["name"],
            "organizationId": user["organization_id"],
            "role": user["role"],
            "festivalScope": user["festival_scope"],
        },
    )


@router.post("/me/password")
def change_password(
    body: PasswordChangeIn, request: Request, user: User, connection: Db, response: Response
):
    """본인 비밀번호 변경.

    운영자 화면은 초기 비밀번호를 발급하고 "로그인한 뒤 변경하라"고 안내해 왔지만
    정작 변경할 방법이 없었다. 변경하면 이 계정의 리프레시 토큰을 전부 폐기해서
    유출된 예전 비밀번호로 이미 열린 세션이 계속 살아 있지 않게 한다.
    """
    row = one(
        connection, "SELECT password_hash FROM users WHERE id=%s AND status='ACTIVE'", (user["id"],)
    )
    if not row or not tokens.verify_password(body.current_password, row["password_hash"]):
        raise unauthorized("INVALID_CREDENTIALS", "현재 비밀번호가 올바르지 않습니다.")
    connection.execute(
        "UPDATE users SET password_hash=%s WHERE id=%s",
        (tokens.hash_password(body.new_password), user["id"]),
    )
    revoke_refresh_tokens(connection, (user["id"],))
    logged(connection, request, user, None, "PASSWORD_CHANGE", "USER", str(user["id"]))
    return success(
        request,
        {
            "accessToken": tokens.access_token(str(user["id"]), str(user["membership_id"])),
            "refreshToken": issue_refresh_token(connection, user["id"]),
            "tokenType": "Bearer",
        },
    )
