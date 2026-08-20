import secrets
from typing import Literal

from fastapi import APIRouter, Query, Request, Response

from app.db import all_rows, keyset, one
from app.deps import Db, IdempotencyKey, Operator, Scope, Visitor
from app.errors import conflict, found
from app.http import cursor_params, idempotent, logged, paged, success
from app.schemas import ContainerRentalIn, PloggingIn


def visitor_by_code(connection, festival_id, code):
    return one(
        connection,
        "SELECT id FROM visitor_sessions\n        WHERE festival_id=%s AND activity_code=%s AND ended_at IS NULL AND expires_at>now() FOR SHARE",
        (festival_id, code),
    )


def list_plogging(connection, params):
    return all_rows(
        connection,
        f"SELECT p.id,p.submission_code,v.activity_code AS visitor_code,\n        p.bag_count,p.location,p.points,p.verified_at,u.email AS operator_email\n        FROM plogging_submissions p JOIN visitor_sessions v ON v.id=p.visitor_session_id\n        JOIN users u ON u.id=p.operator_id WHERE p.festival_id=%(festival_id)s\n        AND (%(visitor_id)s::uuid IS NULL OR p.visitor_session_id=%(visitor_id)s)\n        AND {keyset('verified_at', 'p')} ORDER BY p.verified_at DESC,p.id DESC LIMIT %(limit)s",
        params,
    )


def list_rentals(connection, params):
    return all_rows(
        connection,
        f"SELECT r.id,r.rental_code,v.activity_code AS visitor_code,r.container_type,\n        r.quantity,r.station,r.rented_at,r.returned_at,u.email AS operator_email,\n        CASE WHEN r.returned_at IS NULL THEN 'RENTED' ELSE 'RETURNED' END AS status,\n        CASE WHEN r.returned_at IS NULL THEN 'WAITING' ELSE 'ISSUED' END AS stamp_status,\n        CASE WHEN r.returned_at IS NULL THEN 0 ELSE 50 END AS stamp_points\n        FROM container_rentals r JOIN visitor_sessions v ON v.id=r.visitor_session_id\n        JOIN users u ON u.id=r.operator_id WHERE r.festival_id=%(festival_id)s\n        AND (%(visitor_id)s::uuid IS NULL OR r.visitor_session_id=%(visitor_id)s)\n        AND {keyset('rented_at', 'r')} ORDER BY r.rented_at DESC,r.id DESC LIMIT %(limit)s",
        params,
    )


def history(connection, festival_id, kind, limit, cursor, request: Request, visitor_id=None):
    loader, column = (
        (list_plogging, "verified_at") if kind == "plogging" else (list_rentals, "rented_at")
    )
    rows = loader(
        connection,
        {"festival_id": festival_id, "visitor_id": visitor_id, **cursor_params(cursor, limit)},
    )
    rows, page = paged(rows, limit, column)
    return success(request, rows, page=page)


router = APIRouter(tags=["activities"])


@router.get("/visitor/activity-profile")
def profile(request: Request, response: Response, visitor: Visitor, connection: Db):
    return success(
        request,
        found(
            one(
                connection,
                "SELECT activity_code AS visitor_code FROM visitor_sessions WHERE id=%s",
                (visitor["id"],),
            )
        ),
    )


@router.get("/visitor/activities/{kind}")
def visitor_history(
    kind: Literal["plogging", "rentals"],
    request: Request,
    response: Response,
    visitor: Visitor,
    connection: Db,
    limit: int = Query(100, ge=1, le=200),
    cursor: str | None = None,
):
    return history(
        connection,
        visitor["festival_id"],
        kind,
        limit,
        cursor,
        request=request,
        visitor_id=visitor["id"],
    )


@router.get("/admin/festivals/{festival_id}/activities/{kind}")
def admin_history(
    festival_id: str,
    kind: Literal["plogging", "rentals"],
    request: Request,
    response: Response,
    _: Scope,
    user: Operator,
    connection: Db,
    limit: int = Query(100, ge=1, le=200),
    cursor: str | None = None,
):
    return history(connection, festival_id, kind, limit, cursor, request=request)


@router.post("/admin/festivals/{festival_id}/activities/plogging", status_code=201)
def certify(
    festival_id: str,
    body: PloggingIn,
    request: Request,
    response: Response,
    _: Scope,
    user: Operator,
    connection: Db,
    idempotency_key: IdempotencyKey = None,
):

    def work():
        visitor = found(
            visitor_by_code(connection, festival_id, body.visitor_code.strip().upper()),
            "해당 축제의 유효한 방문객 코드를 확인해 주세요.",
        )
        row = one(
            connection,
            "INSERT INTO plogging_submissions\n        (festival_id,visitor_session_id,submission_code,bag_count,location,points,operator_id)\n        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (
                festival_id,
                visitor["id"],
                "PL-" + secrets.token_hex(8).upper(),
                body.bag_count,
                body.location,
                body.bag_count * 30,
                user["id"],
            ),
        )
        connection.execute(
            "INSERT INTO point_ledger(visitor_session_id,plogging_submission_id,points_delta,reason)\n        VALUES(%s,%s,%s,'PLOGGING')",
            (row["visitor_session_id"], row["id"], row["points"]),
        )
        logged(
            connection,
            request,
            user,
            festival_id,
            "VERIFY",
            "PLOGGING",
            row["id"],
            after_data={"points": row["points"], "bagCount": row["bag_count"]},
        )
        return (
            201,
            {
                **row,
                "visitor_code": body.visitor_code.strip().upper(),
                "operator_email": user["email"],
            },
        )

    return idempotent(
        connection,
        request,
        response,
        key=idempotency_key,
        scope=f"plogging:{festival_id}:{user['id']}",
        body=body.model_dump(),
        work=work,
    )


@router.post("/admin/festivals/{festival_id}/activities/rentals", status_code=201)
def rent(
    festival_id: str,
    body: ContainerRentalIn,
    request: Request,
    response: Response,
    _: Scope,
    user: Operator,
    connection: Db,
    idempotency_key: IdempotencyKey = None,
):

    def work():
        visitor = found(
            visitor_by_code(connection, festival_id, body.visitor_code.strip().upper()),
            "해당 축제의 유효한 방문객 코드를 확인해 주세요.",
        )
        row = one(
            connection,
            "INSERT INTO container_rentals\n        (festival_id,visitor_session_id,rental_code,container_type,quantity,station,operator_id)\n        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (
                festival_id,
                visitor["id"],
                "RC-" + secrets.token_hex(8).upper(),
                body.container_type,
                body.quantity,
                body.station,
                user["id"],
            ),
        )
        logged(
            connection,
            request,
            user,
            festival_id,
            "RENT",
            "CONTAINER_RENTAL",
            row["id"],
            after_data={"quantity": row["quantity"], "containerType": row["container_type"]},
        )
        return (
            201,
            {
                **row,
                "visitor_code": body.visitor_code.strip().upper(),
                "operator_email": user["email"],
                "status": "RENTED",
                "stamp_status": "WAITING",
                "stamp_points": 0,
            },
        )

    return idempotent(
        connection,
        request,
        response,
        key=idempotency_key,
        scope=f"rental:{festival_id}:{user['id']}",
        body=body.model_dump(),
        work=work,
    )


@router.post("/admin/festivals/{festival_id}/activities/rentals/{rental_id}/return")
def return_container(
    festival_id: str,
    rental_id: str,
    request: Request,
    response: Response,
    _: Scope,
    user: Operator,
    connection: Db,
    idempotency_key: IdempotencyKey = None,
):

    def work():
        row = found(
            one(
                connection,
                "SELECT * FROM container_rentals WHERE id=%s AND festival_id=%s FOR UPDATE",
                (rental_id, festival_id),
            )
        )
        if row["returned_at"] is not None:
            raise conflict("ALREADY_RETURNED", "이미 반납 처리된 대여 건입니다.")
        updated = one(
            connection,
            "UPDATE container_rentals SET returned_at=now(),returned_by=%s WHERE id=%s RETURNING *",
            (user["id"], rental_id),
        )
        connection.execute(
            "INSERT INTO point_ledger(visitor_session_id,container_rental_id,points_delta,reason)\n        VALUES(%s,%s,50,'REUSABLE_CUP')",
            (updated["visitor_session_id"], updated["id"]),
        )
        logged(
            connection,
            request,
            user,
            festival_id,
            "RETURN",
            "CONTAINER_RENTAL",
            rental_id,
            after_data={"points": 50},
        )
        return (
            200,
            {**updated, "status": "RETURNED", "stamp_status": "ISSUED", "stamp_points": 50},
        )

    return idempotent(
        connection,
        request,
        response,
        key=idempotency_key,
        scope=f"return:{festival_id}:{rental_id}",
        body={},
        work=work,
    )
