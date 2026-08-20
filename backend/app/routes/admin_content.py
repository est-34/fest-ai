from fastapi import APIRouter, Request, Response

from app.db import all_rows, jsonb, one
from app.deps import Db, Manager, ManagerOrReviewer, Operator, Scope
from app.domain import validate_content_review
from app.errors import bad_request, found, unprocessable
from app.http import created, logged, scoped, success
from app.schemas import AIDecisionIn, ContentItemIn, ContentVersionIn, PublishContentIn, ReviewIn

VERSIONS_SQL = "SELECT cv.*,coalesce(jsonb_agg(jsonb_build_object('reviewerId',ca.reviewer_id,\n    'decision',ca.decision,'comment',ca.comment,'decidedAt',ca.decided_at)) FILTER(WHERE ca.id IS NOT NULL),'[]') reviews\n    FROM content_versions cv LEFT JOIN content_approvals ca ON ca.content_version_id=cv.id\n    WHERE cv.content_item_id=ANY(%s::uuid[]) GROUP BY cv.id ORDER BY cv.version_no DESC"


def versions_by_item(connection, item_ids: list) -> dict[str, list[dict]]:
    grouped: dict[str, list[dict]] = {str(item_id): [] for item_id in item_ids}
    if item_ids:
        for version in all_rows(
            connection, VERSIONS_SQL, ([str(item_id) for item_id in item_ids],)
        ):
            grouped[str(version["content_item_id"])].append(version)
    return grouped


router = APIRouter(tags=["admin-content"])


@router.get("/admin/festivals/{festival_id}/content-items")
def items(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    rows = all_rows(
        connection,
        "SELECT ci.*,cv.version_no,cv.language,cv.status AS published_version_status\n        FROM content_items ci LEFT JOIN content_versions cv ON cv.id=ci.published_version_id\n        WHERE ci.festival_id=%s ORDER BY ci.updated_at DESC",
        (festival_id,),
    )
    grouped = versions_by_item(connection, [row["id"] for row in rows])
    for row in rows:
        row["versions"] = grouped[str(row["id"])]
    return success(request, rows)


@router.post("/admin/festivals/{festival_id}/content-items", status_code=201)
def create_item(
    festival_id: str,
    body: ContentItemIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    if bool(body.resource_type) != bool(body.resource_id):
        raise bad_request("VALIDATION_ERROR", "resourceType과 resourceId는 함께 입력해야 합니다.")
    if body.resource_type == "PROGRAM" and (
        not one(
            connection,
            "SELECT 1 FROM programs WHERE id=%s AND festival_id=%s",
            (body.resource_id, festival_id),
        )
    ):
        raise bad_request("FESTIVAL_SCOPE_MISMATCH", "프로그램이 같은 축제에 속하지 않습니다.")
    row = one(
        connection,
        "INSERT INTO content_items(festival_id,content_type,resource_type,resource_id,slug) VALUES(%s,%s,%s,%s,%s) RETURNING *",
        (festival_id, body.content_type, body.resource_type, body.resource_id, body.slug),
    )
    created(connection, request, user, festival_id, "CONTENT_ITEM", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/content-items/{item_id}")
def item_detail(
    festival_id: str, item_id: str, request: Request, _: Scope, connection: Db, response: Response
):
    item = found(
        one(
            connection,
            "SELECT * FROM content_items WHERE id=%s AND festival_id=%s",
            (item_id, festival_id),
        )
    )
    item["versions"] = versions_by_item(connection, [item_id])[str(item_id)]
    return success(request, item)


@router.post("/admin/festivals/{festival_id}/content-items/{item_id}/versions", status_code=201)
def create_version(
    festival_id: str,
    item_id: str,
    body: ContentVersionIn,
    request: Request,
    _: Scope,
    user: Operator,
    connection: Db,
    response: Response,
):
    scoped(connection, "content_items", item_id, festival_id)
    row = one(
        connection,
        "INSERT INTO content_versions(content_item_id,author_id,version_no,language,body,change_note)\n        SELECT %(item_id)s,%(created_by)s,coalesce(max(version_no),0)+1,%(language)s,%(value)s,%(change_note)s FROM content_versions\n        WHERE content_item_id=%(item_id)s AND language=%(language)s RETURNING *",
        {
            "item_id": item_id,
            "created_by": user["id"],
            "language": body.language,
            "value": jsonb(body.body),
            "change_note": body.change_note,
        },
    )
    created(connection, request, user, festival_id, "CONTENT_VERSION", row)
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/content-versions/{version_id}/submit")
def submit_version(
    festival_id: str,
    version_id: str,
    request: Request,
    _: Scope,
    user: Operator,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "UPDATE content_versions cv SET status='IN_REVIEW' FROM content_items ci\n        WHERE cv.id=%s AND cv.content_item_id=ci.id AND ci.festival_id=%s AND cv.status='DRAFT' RETURNING cv.*",
        (version_id, festival_id),
    )
    if not row:
        raise bad_request("INVALID_STATE_TRANSITION", "초안 버전만 검수를 요청할 수 있습니다.")
    logged(
        connection,
        request,
        user,
        festival_id,
        "SUBMIT_REVIEW",
        "CONTENT_VERSION",
        version_id,
        after_data=row,
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/content-versions/{version_id}/reviews")
def review_version(
    festival_id: str,
    version_id: str,
    body: ReviewIn,
    request: Request,
    _: Scope,
    user: ManagerOrReviewer,
    connection: Db,
    response: Response,
):
    version = found(
        one(
            connection,
            "SELECT cv.*,ci.content_type FROM content_versions cv JOIN content_items ci ON ci.id=cv.content_item_id\n        WHERE cv.id=%s AND ci.festival_id=%s",
            (version_id, festival_id),
        )
    )
    validate_content_review(version, str(user["id"]), body.decision)
    connection.execute(
        "INSERT INTO content_approvals(content_version_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)",
        (version_id, user["id"], body.decision, body.comment),
    )
    row = one(
        connection,
        "UPDATE content_versions SET status=%s WHERE id=%s RETURNING *",
        (body.decision, version_id),
    )
    logged(
        connection,
        request,
        user,
        festival_id,
        body.decision,
        "CONTENT_VERSION",
        version_id,
        after_data=row,
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/content-items/{item_id}/publish")
def publish_item(
    festival_id: str,
    item_id: str,
    body: PublishContentIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    target = found(
        one(
            connection,
            "SELECT ci.*,cv.status AS version_status,cv.content_item_id FROM content_items ci\n        JOIN content_versions cv ON cv.id=%s WHERE ci.id=%s AND ci.festival_id=%s",
            (body.version_id, item_id, festival_id),
        )
    )
    if str(target["content_item_id"]) != item_id or target["version_status"] != "APPROVED":
        raise unprocessable("CONTENT_NOT_APPROVED", "이 항목의 승인된 버전만 게시할 수 있습니다.")
    row = one(
        connection,
        "UPDATE content_items SET published_version_id=%s,lifecycle_status='PUBLISHED',updated_at=now() WHERE id=%s RETURNING *",
        (body.version_id, item_id),
    )
    if row["resource_type"] == "PROGRAM":
        connection.execute(
            "UPDATE programs SET status='PUBLISHED',updated_at=now(),version=version+1 WHERE id=%s AND festival_id=%s",
            (row["resource_id"], festival_id),
        )
    logged(
        connection, request, user, festival_id, "PUBLISH", "CONTENT_ITEM", item_id, after_data=row
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/content-items/{item_id}/unpublish")
def unpublish_item(
    festival_id: str,
    item_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "UPDATE content_items SET lifecycle_status='UNPUBLISHED',updated_at=now()\n        WHERE id=%s AND festival_id=%s AND lifecycle_status='PUBLISHED' RETURNING *",
        (item_id, festival_id),
    )
    if not row:
        raise bad_request("INVALID_STATE_TRANSITION", "게시 중인 콘텐츠만 종료할 수 있습니다.")
    if row["resource_type"] == "PROGRAM":
        connection.execute(
            "UPDATE programs SET status='UNPUBLISHED',updated_at=now(),version=version+1 WHERE id=%s",
            (row["resource_id"],),
        )
    logged(
        connection, request, user, festival_id, "UNPUBLISH", "CONTENT_ITEM", item_id, after_data=row
    )
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/ai/reviews")
def ai_reviews(
    festival_id: str,
    request: Request,
    _: Scope,
    user: ManagerOrReviewer,
    connection: Db,
    response: Response,
    status: str = "OPEN",
):
    rows = all_rows(
        connection,
        "SELECT r.*,m.question,m.answer,m.safety_status,m.model_version FROM ai_message_reports r\n        JOIN ai_messages m ON m.id=r.message_id JOIN ai_conversations c ON c.id=m.conversation_id\n        WHERE c.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR r.status=%(status)s)\n        ORDER BY r.created_at",
        {"festival_id": festival_id, "status": status},
    )
    return success(request, rows)


@router.post("/admin/festivals/{festival_id}/ai/reviews/{review_id}/decision")
def ai_decision(
    festival_id: str,
    review_id: str,
    body: AIDecisionIn,
    request: Request,
    _: Scope,
    user: ManagerOrReviewer,
    connection: Db,
    response: Response,
):
    row = found(
        one(
            connection,
            "UPDATE ai_message_reports r SET status='CLOSED',decision=%s,reviewer_id=%s,reviewed_at=now()\n        FROM ai_messages m,ai_conversations c WHERE r.id=%s AND r.message_id=m.id AND m.conversation_id=c.id\n        AND c.festival_id=%s AND r.status='OPEN' RETURNING r.*",
            (body.decision, user["id"], review_id, festival_id),
        )
    )
    return success(request, row)
