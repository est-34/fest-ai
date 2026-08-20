from fastapi import APIRouter, Request, Response

from app import tokens
from app.db import all_rows, one, set_clause
from app.deps import Db, Merchant
from app.errors import bad_request, conflict, forbidden
from app.http import created, logged, success
from app.routes.rewards import insert_coupon, redeem_issue
from app.schemas import BusinessEventIn, BusinessPatch, CouponIn, CouponRedeemIn, CouponReverseIn


def update_business_select_festival_businesses(connection, params=(), *, values):
    clause, values_params = set_clause(values) if values else ("", [])
    params = [*values_params, *params]
    return one(
        connection,
        f"UPDATE festival_businesses SET {(clause + ',' if clause else '')}participation_status='SUBMITTED',\n        review_comment=NULL,version=version+1,updated_at=now() WHERE id=%s AND version=%s RETURNING *",
        params,
    )


def owned_business(connection, business_id: str, user: dict, *, approved: bool = False) -> dict:
    row = one(
        connection,
        "SELECT fb.*,b.name,b.registration_no FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id\n        JOIN festivals f ON f.id=fb.festival_id WHERE fb.id=%s AND fb.owner_membership_id=%s AND f.organization_id=%s",
        (business_id, user["membership_id"], user["organization_id"]),
    )
    if not row:
        raise forbidden("BUSINESS_SCOPE_DENIED", "본인 업체만 접근할 수 있습니다.")
    if approved and row["participation_status"] != "APPROVED":
        raise bad_request("BUSINESS_NOT_APPROVED", "승인된 참여업체만 사용할 수 있습니다.")
    return row


router = APIRouter(tags=["merchant"])


@router.get("/merchant/businesses")
def businesses(request: Request, user: Merchant, connection: Db, response: Response):
    rows = all_rows(
        connection,
        "SELECT DISTINCT ON (fb.id) fb.*,b.name,b.registration_no,b.address,bo.booth_no,bo.area_id\n        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id LEFT JOIN booths bo ON bo.festival_business_id=fb.id\n        WHERE fb.owner_membership_id=%s ORDER BY fb.id,bo.booth_no",
        (user["membership_id"],),
    )
    rows.sort(key=lambda row: row["updated_at"], reverse=True)
    return success(request, rows)


@router.patch("/merchant/businesses/{business_id}")
def update_business(
    business_id: str,
    body: BusinessPatch,
    request: Request,
    user: Merchant,
    connection: Db,
    response: Response,
):
    before = owned_business(connection, business_id, user)
    if before["participation_status"] not in {"DRAFT", "SUBMITTED", "REJECTED", "APPROVED"}:
        raise bad_request("INVALID_STATE_TRANSITION", "수정 가능한 업체 상태가 아닙니다.")
    if body.name is not None:
        connection.execute(
            "UPDATE businesses SET name=%s,updated_at=now() WHERE id=%s",
            (body.name, before["business_id"]),
        )
    values = body.model_dump(exclude_none=True, exclude={"name", "version"})
    if not values and body.name is None:
        raise bad_request("VALIDATION_ERROR", "변경할 값이 없습니다.")
    row = update_business_select_festival_businesses(
        connection, (business_id, body.version), values=values
    )
    if not row:
        raise conflict("RESOURCE_VERSION_CONFLICT", "업체 정보가 이미 변경되었습니다.")
    logged(
        connection,
        request,
        user,
        str(row["festival_id"]),
        "SUBMIT",
        "FESTIVAL_BUSINESS",
        business_id,
        before_data=before,
        after_data=row,
    )
    return success(request, row)


@router.post("/merchant/businesses/{business_id}/coupons", status_code=201)
def create_coupon(
    business_id: str,
    body: CouponIn,
    request: Request,
    user: Merchant,
    connection: Db,
    response: Response,
):
    business = owned_business(connection, business_id, user, approved=True)
    row = insert_coupon(connection, business_id, body, user["id"])
    created(connection, request, user, str(business["festival_id"]), "COUPON", row)
    return success(request, row)


@router.post("/merchant/coupon-issues/{issue_id}/redeem")
def redeem_coupon(
    issue_id: str,
    body: CouponRedeemIn,
    request: Request,
    user: Merchant,
    connection: Db,
    response: Response,
):
    issue = one(
        connection,
        "SELECT ci.*,(ci.expires_at<=now()) AS expired,c.festival_business_id,c.name,fb.festival_id\n        FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id JOIN festival_businesses fb ON fb.id=c.festival_business_id\n        WHERE ci.id=%s AND fb.owner_membership_id=%s FOR UPDATE OF ci",
        (issue_id, user["membership_id"]),
    )
    if not issue:
        raise forbidden("BUSINESS_SCOPE_DENIED", "본인 업체의 쿠폰만 처리할 수 있습니다.")
    if issue["issue_token_hash"] != tokens.hash_token(body.issue_token):
        raise bad_request("INVALID_COUPON_TOKEN", "쿠폰 토큰이 일치하지 않습니다.")
    return success(
        request, redeem_issue(connection, request, issue, user["id"], str(issue["festival_id"]))
    )


@router.post("/merchant/coupon-redemptions/{redemption_id}/reverse")
def reverse_coupon(
    redemption_id: str,
    body: CouponReverseIn,
    request: Request,
    user: Merchant,
    connection: Db,
    response: Response,
):
    redemption = one(
        connection,
        "SELECT cr.*,fb.festival_id FROM coupon_redemptions cr JOIN festival_businesses fb ON fb.id=cr.festival_business_id\n        WHERE cr.id=%s AND fb.owner_membership_id=%s FOR UPDATE OF cr",
        (redemption_id, user["membership_id"]),
    )
    if not redemption:
        raise forbidden("BUSINESS_SCOPE_DENIED", "본인 업체의 쿠폰 사용만 취소할 수 있습니다.")
    if redemption["status"] != "REDEEMED":
        raise conflict("INVALID_COUPON_STATUS", "이미 취소된 사용 내역입니다.")
    row = one(
        connection,
        "UPDATE coupon_redemptions SET status='REVERSED',reversed_at=now(),reversal_reason=%s WHERE id=%s RETURNING *",
        (body.reason, redemption_id),
    )
    connection.execute(
        "UPDATE coupon_issues SET status=CASE WHEN expires_at>now() THEN 'ISSUED' ELSE 'EXPIRED' END WHERE id=%s",
        (redemption["coupon_issue_id"],),
    )
    logged(
        connection,
        request,
        user,
        str(redemption["festival_id"]),
        "REVERSE",
        "COUPON_REDEMPTION",
        redemption_id,
        before_data=redemption,
        after_data=row,
    )
    return success(request, row)


@router.post("/merchant/businesses/{business_id}/events", status_code=201)
def record_business_event(
    business_id: str,
    body: BusinessEventIn,
    request: Request,
    user: Merchant,
    connection: Db,
    response: Response,
):
    business = owned_business(connection, business_id, user, approved=True)
    if body.event_type == "SALE" and body.sales_amount is None:
        raise bad_request("VALIDATION_ERROR", "매출 이벤트에는 금액이 필요합니다.")
    row = one(
        connection,
        "INSERT INTO business_events(festival_business_id,event_type,sales_amount,source) VALUES(%s,%s,%s,%s) RETURNING *",
        (business_id, body.event_type, body.sales_amount, body.source),
    )
    created(connection, request, user, str(business["festival_id"]), "BUSINESS_EVENT", row)
    return success(request, row)


@router.get("/merchant/businesses/{business_id}/performance")
def performance(
    business_id: str, request: Request, user: Merchant, connection: Db, response: Response
):
    owned_business(connection, business_id, user)
    metrics = all_rows(
        connection,
        "SELECT event_type,count(*)::int AS count,coalesce(sum(sales_amount),0) AS sales_amount\n        FROM business_events WHERE festival_business_id=%s GROUP BY event_type ORDER BY event_type",
        (business_id,),
    )
    coupons = one(
        connection,
        "SELECT count(ci.id)::int AS issued,count(cr.id) FILTER(WHERE cr.status='REDEEMED')::int AS redeemed\n        FROM coupons c LEFT JOIN coupon_issues ci ON ci.coupon_id=c.id LEFT JOIN coupon_redemptions cr ON cr.coupon_issue_id=ci.id\n        WHERE c.festival_business_id=%s",
        (business_id,),
    )
    return success(request, {"events": metrics, "coupons": coupons})
