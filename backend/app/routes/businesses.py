from fastapi import APIRouter, Request, Response

from app import tokens
from app.db import all_rows, jsonb, one
from app.deps import Db, IfMatch, Manager, ManagerOrReviewer, Scope
from app.errors import bad_request, found
from app.http import cache_public, created, in_festival, logged, patch_row, scoped, success
from app.routes.public import published_festival
from app.schemas import BusinessIn, FestivalBusinessPatch, MerchantInviteIn, ReviewIn

INVITATION_HOURS = 72
MIN_COMPARISON_SAMPLE = 5
router = APIRouter(tags=["businesses"])


@router.get("/public/festivals/{festival_code}/businesses")
def public_businesses(
    festival_code: str,
    request: Request,
    response: Response,
    connection: Db,
    category: str | None = None,
):
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        "SELECT DISTINCT ON (fb.id) fb.id,b.name,fb.category,fb.description,fb.menu,\n        fb.operating_hours,fb.accessibility,b.address,bo.booth_no,bo.area_id,a.name AS area_name\n        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id\n        LEFT JOIN booths bo ON bo.festival_business_id=fb.id LEFT JOIN festival_areas a ON a.id=bo.area_id\n        WHERE fb.festival_id=%(festival_id)s AND fb.participation_status='APPROVED' AND b.status='ACTIVE'\n          AND (%(category)s::text IS NULL OR fb.category=%(category)s) ORDER BY fb.id,bo.booth_no",
        {"festival_id": festival["id"], "category": category},
    )
    rows.sort(key=lambda row: row["name"])
    cache_public(response, 60)
    return success(request, rows)


@router.get("/admin/festivals/{festival_id}/businesses")
def businesses(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    status: str | None = None,
):
    rows = all_rows(
        connection,
        "SELECT DISTINCT ON (fb.id) fb.*,b.registration_no,b.name,b.address,\n        bo.id AS booth_id,bo.booth_no,bo.area_id\n        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id LEFT JOIN booths bo ON bo.festival_business_id=fb.id\n        WHERE fb.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR fb.participation_status=%(status)s)\n        ORDER BY fb.id,bo.booth_no",
        {"festival_id": festival_id, "status": status},
    )
    rows.sort(key=lambda row: row["name"])
    return success(request, rows)


@router.post("/admin/festivals/{festival_id}/businesses", status_code=201)
def create_business(
    festival_id: str,
    body: BusinessIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    business = one(
        connection,
        "INSERT INTO businesses(organization_id,registration_no,name,address)\n        VALUES(%(organization_id)s,%(registration_no)s,%(name)s,%(address)s)\n        ON CONFLICT(organization_id,registration_no) DO UPDATE SET name=excluded.name,address=excluded.address,updated_at=now() RETURNING *",
        {
            "organization_id": user["organization_id"],
            "registration_no": body.registration_no,
            "name": body.name,
            "address": jsonb(body.address),
        },
    )
    row = one(
        connection,
        "INSERT INTO festival_businesses(festival_id,business_id,owner_membership_id,category,description,menu,operating_hours,accessibility)\n        VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
        (
            festival_id,
            business["id"],
            body.owner_membership_id,
            body.category,
            body.description,
            jsonb(body.menu),
            jsonb(body.operating_hours),
            jsonb(body.accessibility),
        ),
    )
    if body.area_id and body.booth_no:
        if not in_festival(connection, "festival_areas", body.area_id, festival_id):
            raise bad_request("AREA_SCOPE_MISMATCH", "부스 구역이 같은 축제에 속하지 않습니다.")
        connection.execute(
            "INSERT INTO booths(festival_business_id,area_id,booth_no) VALUES(%s,%s,%s)",
            (row["id"], body.area_id, body.booth_no),
        )
    created(connection, request, user, festival_id, "FESTIVAL_BUSINESS", row)
    return success(
        request, {**row, "name": business["name"], "registrationNo": business["registration_no"]}
    )


@router.patch("/admin/festivals/{festival_id}/businesses/{business_id}")
def update_festival_business(
    festival_id: str,
    business_id: str,
    body: FestivalBusinessPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    """운영자가 참여업체 속성을 고친다.

    광고 노출(is_sponsored)과 ESG 참여(esg_participating)는 방문객 추천 점수와 광고 분리에
    쓰이는 값인데 설정할 API가 없어 DB를 직접 고치는 수밖에 없었다.
    """
    return success(
        request,
        patch_row(
            connection,
            request,
            user,
            "festival_businesses",
            business_id,
            festival_id,
            body,
            if_match,
        ),
    )


@router.post("/admin/festivals/{festival_id}/businesses/{business_id}/review")
def review_business(
    festival_id: str,
    business_id: str,
    body: ReviewIn,
    request: Request,
    _: Scope,
    user: ManagerOrReviewer,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "UPDATE festival_businesses SET participation_status=%(decision)s,review_comment=%(comment)s,\n        approved_by=%(reviewer)s,approved_at=CASE WHEN %(decision)s='APPROVED' THEN now() ELSE NULL END,\n        version=version+1,updated_at=now()\n        WHERE id=%(business_id)s AND festival_id=%(festival_id)s\n          AND participation_status IN ('SUBMITTED','REJECTED') RETURNING *",
        {
            "decision": body.decision,
            "comment": body.comment,
            "reviewer": user["id"],
            "business_id": business_id,
            "festival_id": festival_id,
        },
    )
    if not row:
        raise bad_request(
            "INVALID_STATE_TRANSITION", "제출 또는 반려 상태의 업체만 검토할 수 있습니다."
        )
    logged(
        connection,
        request,
        user,
        festival_id,
        body.decision,
        "FESTIVAL_BUSINESS",
        business_id,
        after_data=row,
    )
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/businesses/{business_id}/invitations")
def merchant_invitations(
    festival_id: str,
    business_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    """업체에 발급한 상인 계정 초대와 현재 연결된 계정."""
    scoped(connection, "festival_businesses", business_id, festival_id)
    rows = all_rows(
        connection,
        "SELECT mi.id,mi.email,mi.status,mi.expires_at,mi.accepted_at,mi.created_at,\n        (mi.status='PENDING' AND mi.expires_at<=now()) AS expired,u.name AS accepted_name\n        FROM merchant_invitations mi LEFT JOIN memberships m ON m.id=mi.membership_id LEFT JOIN users u ON u.id=m.user_id\n        WHERE mi.festival_business_id=%s ORDER BY mi.created_at DESC",
        (business_id,),
    )
    owner = one(
        connection,
        "SELECT m.id AS membership_id,m.status,u.name,u.email FROM festival_businesses fb\n        JOIN memberships m ON m.id=fb.owner_membership_id JOIN users u ON u.id=m.user_id WHERE fb.id=%s",
        (business_id,),
    )
    return success(request, {"invitations": rows, "owner": owner})


@router.post("/admin/festivals/{festival_id}/businesses/{business_id}/invitations", status_code=201)
def create_merchant_invitation(
    festival_id: str,
    business_id: str,
    body: MerchantInviteIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    """상인 계정 초대 발급.

    계정은 이 링크로만 만들어진다(자율 가입 없음). 사업자 증빙은 BIZ-01 업체 승인 절차에서
    이미 확인하므로 여기서 다시 검증하지 않는다. 토큰 원문은 응답으로 한 번만 나가고
    서버에는 해시만 남는다 — 유출된 DB로 초대를 수락할 수 없게.
    """
    scoped(
        connection, "festival_businesses", business_id, festival_id, "참여업체를 찾을 수 없습니다."
    )
    token = tokens.random_token("mi")
    row = one(
        connection,
        "INSERT INTO merchant_invitations(festival_business_id,email,token_hash,invited_by,expires_at)\n        VALUES(%s,%s,%s,%s,now()+make_interval(hours => %s)) RETURNING id,email,status,expires_at,created_at",
        (
            business_id,
            str(body.email).lower(),
            tokens.hash_token(token),
            user["id"],
            INVITATION_HOURS,
        ),
    )
    logged(
        connection,
        request,
        user,
        festival_id,
        "INVITE",
        "MERCHANT_ACCOUNT",
        str(row["id"]),
        after_data={"email": row["email"], "businessId": business_id},
    )
    return success(
        request,
        {**row, "inviteToken": token, "name": body.name, "expiresInHours": INVITATION_HOURS},
    )


@router.post(
    "/admin/festivals/{festival_id}/businesses/{business_id}/invitations/{invitation_id}/revoke"
)
def revoke_merchant_invitation(
    festival_id: str,
    business_id: str,
    invitation_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "UPDATE merchant_invitations mi SET status='REVOKED' FROM festival_businesses fb\n        WHERE mi.id=%s AND mi.festival_business_id=fb.id AND fb.id=%s AND fb.festival_id=%s AND mi.status='PENDING'\n        RETURNING mi.id,mi.email,mi.status",
        (invitation_id, business_id, festival_id),
    )
    if not row:
        raise bad_request("INVALID_STATE_TRANSITION", "대기 중인 초대만 회수할 수 있습니다.")
    logged(
        connection,
        request,
        user,
        festival_id,
        "REVOKE",
        "MERCHANT_ACCOUNT",
        invitation_id,
        after_data=row,
    )
    return success(request, row)


@router.delete("/admin/festivals/{festival_id}/businesses/{business_id}/merchant", status_code=204)
def deactivate_business_merchant(
    festival_id: str,
    business_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
) -> Response:
    """업체와 연결된 상인 계정을 비활성화한다(축제 종료 후 정리).

    계정을 지우지 않고 비활성화만 한다 — 보유기간(비활성화 후 1년)이 지나면 OPS-11 파기
    배치가 개인정보를 지운다. 업체 연결도 끊어 이후 본인 확인이 성립하지 않게 한다.
    """
    business = found(
        one(
            connection,
            "SELECT owner_membership_id FROM festival_businesses\n        WHERE id=%s AND festival_id=%s",
            (business_id, festival_id),
        )
    )
    if not business["owner_membership_id"]:
        raise bad_request("MERCHANT_NOT_LINKED", "이 업체에 연결된 상인 계정이 없습니다.")
    connection.execute(
        "UPDATE memberships SET status='INACTIVE',deactivated_at=coalesce(deactivated_at,now())\n        WHERE id=%s AND role='MERCHANT'",
        (business["owner_membership_id"],),
    )
    connection.execute(
        "UPDATE festival_businesses SET owner_membership_id=NULL,updated_at=now() WHERE id=%s",
        (business_id,),
    )
    logged(
        connection,
        request,
        user,
        festival_id,
        "DEACTIVATE",
        "MERCHANT_ACCOUNT",
        str(business["owner_membership_id"]),
        after_data={"businessId": business_id},
    )
    return Response(status_code=204)


@router.get("/admin/festivals/{festival_id}/business-performance")
def business_performance(
    festival_id: str, request: Request, _: Scope, user: Manager, connection: Db, response: Response
):
    """BIZ-04 운영자용 업체별 전환 지표와 전체 참여 성과.

    매출은 수집 동의(sales_consent)가 있는 업체만 집계·표시한다. 비교 통계는 표본이
    MIN_COMPARISON_SAMPLE 미만이면 개별 업체 실적이 역산되므로 내려주지 않는다.
    """
    rows = all_rows(
        connection,
        "SELECT fb.id,b.name,fb.category,fb.is_sponsored,fb.esg_participating,fb.sales_consent,\n        coalesce(e.impressions,0)::int AS impressions,coalesce(e.visits,0)::int AS visits,\n        coalesce(k.coupons_issued,0)::int AS coupons_issued,coalesce(k.coupons_redeemed,0)::int AS coupons_redeemed,\n        CASE WHEN fb.sales_consent THEN coalesce(e.sales_amount,0) END AS sales_amount\n        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id\n        LEFT JOIN LATERAL (SELECT count(*) FILTER(WHERE be.event_type='IMPRESSION') AS impressions,\n                                  count(*) FILTER(WHERE be.event_type='VISIT') AS visits,\n                                  coalesce(sum(be.sales_amount),0) AS sales_amount\n                           FROM business_events be WHERE be.festival_business_id=fb.id) e ON true\n        LEFT JOIN LATERAL (SELECT count(ci.id) AS coupons_issued,\n                                  count(cr.id) FILTER(WHERE cr.status='REDEEMED') AS coupons_redeemed\n                           FROM coupons c JOIN coupon_issues ci ON ci.coupon_id=c.id\n                           LEFT JOIN coupon_redemptions cr ON cr.coupon_issue_id=ci.id\n                           WHERE c.festival_business_id=fb.id) k ON true\n        WHERE fb.festival_id=%s AND fb.participation_status='APPROVED'\n        ORDER BY b.name",
        (festival_id,),
    )
    for row in rows:
        row["redemption_rate"] = (
            round(row["coupons_redeemed"] / row["coupons_issued"] * 100, 1)
            if row["coupons_issued"]
            else None
        )
        row["visit_rate"] = (
            round(row["visits"] / row["impressions"] * 100, 1) if row["impressions"] else None
        )
    totals = {
        key: sum((row[key] for row in rows))
        for key in ("impressions", "visits", "coupons_issued", "coupons_redeemed")
    }
    totals["businesses"] = len(rows)
    totals["salesConsented"] = sum((1 for row in rows if row["sales_consent"]))
    comparison = None
    if len(rows) >= MIN_COMPARISON_SAMPLE:
        rates = sorted(
            (row["redemption_rate"] for row in rows if row["redemption_rate"] is not None)
        )
        comparison = {
            "averageRedemptionRate": round(sum(rates) / len(rates), 1) if rates else None,
            "medianRedemptionRate": rates[len(rates) // 2] if rates else None,
            "averageCouponsIssued": round(totals["coupons_issued"] / len(rows), 1),
        }
    return success(
        request,
        {
            "items": rows,
            "totals": totals,
            "comparison": comparison,
            "comparisonSuppressed": comparison is None,
            "minComparisonSample": MIN_COMPARISON_SAMPLE,
            "salesNotice": "매출은 수집 동의를 받은 업체만 집계합니다.",
        },
    )
