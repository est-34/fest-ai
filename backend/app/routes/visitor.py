from datetime import UTC, datetime

from fastapi import APIRouter, Request, Response
from psycopg.errors import UniqueViolation

from app import ai
from app.db import all_rows, jsonb, one
from app.deps import Db, Visitor
from app.domain import (
    classify_issue,
    is_safe_question,
    search_terms,
    select_course,
    supported_language,
)
from app.errors import bad_request, conflict, found, unauthorized
from app.http import active_area, deliveries, success
from app.preprocessing import build_festival_context
from app.privacy import CONSENT_ITEMS, RETENTION_POLICY, WITHDRAWABLE, delete_ai_logs
from app.schemas import (
    ComplaintIn,
    ConsentPatch,
    ConversationIn,
    CoursePlanIn,
    KioskAssistEventIn,
    MessageIn,
    PrivacyRequestIn,
    ReportMessageIn,
    SurveyResponseIn,
    VisitorAreaIn,
    VisitorPreferencesPatch,
)


def session_area_select_festival_areas(connection, params=(), *, valid_hours):
    current_area = f"CASE WHEN area_assigned_at>now()-make_interval(hours => {valid_hours}) THEN current_area_id END"
    return one(
        connection,
        f"SELECT {current_area} AS area_id,area_source,area_assigned_at,\n        (SELECT name FROM festival_areas fa WHERE fa.id={current_area}) AS area_name\n        FROM visitor_sessions WHERE id=%s",
        params,
    )


def session_consents(connection, params=()):
    return one(connection, "SELECT consents FROM visitor_sessions WHERE id=%s", params)


def query_course_candidates(
    connection, festival_id, starts_at, excluded_program_ids, *, interests, area_id, accessibility
):
    params = [festival_id, starts_at, excluded_program_ids]
    clauses = [
        "ps.festival_id=%s",
        "ps.status='OPEN'",
        "p.status='PUBLISHED'",
        "ps.starts_at>=%s",
        "NOT (p.id=ANY(%s::uuid[]))",
    ]
    for clause, value in (
        ("p.category=ANY(%s)", interests),
        ("ps.area_id=%s", area_id),
        ("p.accessibility @> %s", jsonb(accessibility) if accessibility else None),
    ):
        if value:
            clauses.append(clause)
            params.append(value)
    return all_rows(
        connection,
        f"SELECT ps.id,ps.starts_at,ps.ends_at,p.id AS program_id,p.title,p.category,a.name AS area_name\n        FROM program_sessions ps JOIN programs p ON p.id=ps.program_id JOIN festival_areas a ON a.id=ps.area_id\n        WHERE {' AND '.join(clauses)} ORDER BY ps.starts_at LIMIT 50",
        params,
    )


def load_festival_context_rows(connection, festival_id: str) -> dict:
    """Load only the DB columns allowed to become Alan context."""
    return {
        "festival": one(
            connection,
            "SELECT id,code,name,timezone,status,starts_at,ends_at\n            FROM festivals WHERE id=%s",
            (festival_id,),
        ),
        "congestion_samples": all_rows(
            connection,
            "SELECT DISTINCT ON (cs.area_id) cs.area_id,a.name AS area_name,\n            cs.source_type,cs.crowd_level,cs.people_count,cs.estimated_wait_min,cs.captured_at,cs.expires_at\n            FROM crowd_snapshots cs JOIN festival_areas a ON a.id=cs.area_id\n            WHERE cs.festival_id=%s ORDER BY cs.area_id,cs.captured_at DESC LIMIT 20",
            (festival_id,),
        ),
        "congestion_recent": all_rows(
            connection,
            "SELECT cs.area_id,cs.crowd_level,cs.people_count,cs.captured_at\n            FROM crowd_snapshots cs WHERE cs.festival_id=%s AND cs.captured_at>now()-interval '2 hours'\n            ORDER BY cs.area_id,cs.captured_at",
            (festival_id,),
        ),
        "visitor_count_samples": [
            one(
                connection,
                "SELECT\n            count(*) FILTER (WHERE ended_at IS NULL AND expires_at>now())::int AS active_sessions,\n            count(*) FILTER (WHERE created_at>=now()-interval '24 hours')::int AS created_last_24h,\n            count(*) FILTER (WHERE ended_at>=now()-interval '24 hours')::int AS ended_last_24h,\n            now() AS sampled_at\n            FROM visitor_sessions WHERE festival_id=%s",
                (festival_id,),
            )
        ],
        "ops_tickets": all_rows(
            connection,
            "SELECT t.ticket_type,t.title,t.priority,t.status,a.name AS area_name,\n            t.created_at,t.updated_at FROM ops_tickets t LEFT JOIN festival_areas a ON a.id=t.area_id\n            WHERE t.festival_id=%s AND t.status NOT IN ('RESOLVED','CLOSED')\n            ORDER BY CASE t.priority WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'NORMAL' THEN 3 ELSE 4 END,\n                     t.updated_at DESC LIMIT 20",
            (festival_id,),
        ),
        "announcements": all_rows(
            connection,
            "SELECT a.title,a.severity,a.status,a.starts_at,a.ends_at,a.updated_at\n            FROM announcements a WHERE a.festival_id=%s\n              AND a.status IN ('ACTIVE','SCHEDULED')\n              AND (a.ends_at IS NULL OR a.ends_at>now()-interval '24 hours')\n            ORDER BY CASE a.severity WHEN 'EMERGENCY' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END,\n                     a.starts_at DESC NULLS LAST LIMIT 10",
            (festival_id,),
        ),
        "esg_measurements": all_rows(
            connection,
            "SELECT m.name AS metric_name,m.category,em.value,v.unit,v.target,\n            em.status,em.measured_at FROM esg_measurements em\n            JOIN esg_metric_versions v ON v.id=em.metric_version_id\n            JOIN esg_metrics m ON m.id=v.metric_id\n            WHERE em.festival_id=%s AND em.status='APPROVED'\n            ORDER BY em.measured_at DESC LIMIT 20",
            (festival_id,),
        ),
        "programs": all_rows(
            connection,
            "SELECT p.slug,p.title,p.category,a.name AS area_name,\n            ps.starts_at,ps.ends_at,ps.created_at,ps.updated_at,\n            (ps.updated_at>ps.created_at+interval '1 minute') AS rescheduled\n            FROM programs p JOIN program_sessions ps ON ps.program_id=p.id\n            LEFT JOIN festival_areas a ON a.id=ps.area_id\n            WHERE p.festival_id=%s AND p.status IN ('PUBLISHED','UNPUBLISHED')\n              AND ps.starts_at>=now()-interval '2 hours'\n            ORDER BY ps.starts_at LIMIT 15",
            (festival_id,),
        ),
        "facilities": all_rows(
            connection,
            "SELECT f.name,f.facility_type,a.name AS area_name\n            FROM facilities f JOIN festival_areas a ON a.id=f.area_id\n            WHERE f.festival_id=%s AND f.status='ACTIVE'\n            ORDER BY f.facility_type,f.name LIMIT 30",
            (festival_id,),
        ),
    }


AREA_VALID_HOURS = 2


def owned_conversation(connection, conversation_id: str, visitor_id) -> None:
    found(
        one(
            connection,
            "SELECT 1 FROM ai_conversations WHERE id=%s AND visitor_session_id=%s",
            (conversation_id, visitor_id),
        ),
        "대화를 찾을 수 없습니다.",
    )


def session_area(connection, visitor_id) -> dict:
    return session_area_select_festival_areas(
        connection, (visitor_id,), valid_hours=AREA_VALID_HOURS
    )


router = APIRouter(tags=["visitor"])


@router.delete("/visitor-sessions/current", status_code=204)
def end_session(visitor: Visitor, connection: Db, request: Request, response: Response) -> Response:
    connection.execute(
        "UPDATE visitor_sessions SET ended_at=now(),accessibility_preferences='{}',consents='{}',\n        current_area_id=NULL,area_source=NULL,area_assigned_at=NULL WHERE id=%s",
        (visitor["id"],),
    )
    return Response(status_code=204)


@router.get("/visitor-sessions/current/area")
def current_area(request: Request, visitor: Visitor, connection: Db, response: Response):
    """VIS-12 현재 구역. 판정하지 못한 상태를 정상으로 보고 전체 대상 콘텐츠로 폴백한다."""
    return success(
        request, {**session_area(connection, visitor["id"]), "validHours": AREA_VALID_HOURS}
    )


@router.put("/visitor-sessions/current/area")
def set_area(
    body: VisitorAreaIn, request: Request, visitor: Visitor, connection: Db, response: Response
):
    """진입 QR 지점 또는 방문객의 수동 선택으로 구역을 판정한다. 브라우저 위치정보는 쓰지 않는다."""
    if body.area_id and (not active_area(connection, body.area_id, visitor["festival_id"])):
        raise bad_request("AREA_SCOPE_MISMATCH", "이 축제의 구역이 아닙니다.")
    connection.execute(
        "UPDATE visitor_sessions SET current_area_id=%(area_id)s,area_source=%(area_source)s,\n        area_assigned_at=CASE WHEN %(area_id)s::uuid IS NULL THEN NULL ELSE now() END WHERE id=%(visitor_id)s",
        {
            "area_id": body.area_id,
            "area_source": body.source if body.area_id else None,
            "visitor_id": visitor["id"],
        },
    )
    return success(
        request, {**session_area(connection, visitor["id"]), "validHours": AREA_VALID_HOURS}
    )


@router.patch("/visitor-sessions/current")
def update_preferences(
    body: VisitorPreferencesPatch,
    request: Request,
    visitor: Visitor,
    connection: Db,
    response: Response,
):
    festival = one(
        connection,
        "SELECT supported_languages,default_language FROM festivals WHERE id=%s",
        (visitor["festival_id"],),
    )
    language = supported_language(
        body.language or visitor["language"],
        festival["supported_languages"],
        festival["default_language"],
    )
    row = one(
        connection,
        "UPDATE visitor_sessions SET language=%s,accessibility_preferences=coalesce(%s,accessibility_preferences)\n        WHERE id=%s RETURNING id,language,accessibility_preferences,expires_at",
        (
            language,
            jsonb(body.accessibility_preferences)
            if body.accessibility_preferences is not None
            else None,
            visitor["id"],
        ),
    )
    return success(request, row)


@router.get("/visitor/announcements")
def visitor_announcements(request: Request, visitor: Visitor, connection: Db, response: Response):
    """VIS-07 구역 대상 공지 선별 + OPS-10 세션별 노출 기록.

    공개 목록(`/public/.../announcements`)은 세션이 없어 구역을 알 수 없으므로 전체 공지만
    낼 수 있다. 여기서는 VIS-12 판정 결과로 targetAreaIds를 선별하고, 응답에 실제로 실린
    공지를 세션별로 남겨 운영자가 도달 결과를 확인할 수 있게 한다.

    구역을 판정하지 못한 세션에는 전체 대상 공지만 노출한다. 다만 안전 관련 긴급 공지는
    구역 판정 여부와 무관하게 전달한다(VIS-12 규칙).
    """
    area = session_area(connection, visitor["id"])
    rows = all_rows(
        connection,
        "SELECT a.id,a.title,a.severity,a.audience,a.target_area_ids,a.starts_at,a.ends_at,\n        cv.body,cv.language,a.updated_at FROM announcements a JOIN content_versions cv ON cv.id=a.content_version_id\n        WHERE a.festival_id=%(festival_id)s AND a.status IN ('ACTIVE','SCHEDULED') AND a.starts_at<=now()\n          AND (a.ends_at IS NULL OR a.ends_at>now()) AND a.audience ? 'VISITOR' AND cv.status='APPROVED'\n          AND (a.target_area_ids='[]'::jsonb OR a.severity='EMERGENCY'\n               OR (%(area_id)s::uuid IS NOT NULL AND a.target_area_ids ? %(area_id)s::text))\n        ORDER BY CASE a.severity WHEN 'EMERGENCY' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END,a.starts_at DESC",
        {
            "festival_id": visitor["festival_id"],
            "area_id": str(area["area_id"]) if area["area_id"] else None,
        },
    )
    deliveries(
        connection,
        visitor["festival_id"],
        "ANNOUNCEMENT",
        [row["id"] for row in rows],
        visitor["id"],
    )
    return success(
        request,
        {
            "items": rows,
            "area": area,
            "channel": {
                "type": "WEB_POLL",
                "pollSeconds": 30,
                "limitation": "이 화면을 열어 둔 동안에만 새 공지가 도착합니다. 화면을 닫거나 다른 앱을 쓰는 동안에는 알림이 도달하지 않으므로, 긴급 상황은 현장 방송과 안내 인력 안내를 함께 확인해 주세요.",
            },
        },
    )


@router.post("/visitor/kiosk-assist-events", status_code=204)
def kiosk_assist_event(
    body: KioskAssistEventIn, visitor: Visitor, connection: Db, request: Request, response: Response
) -> Response:
    """KIOSK-A11Y-01 익명 효과 지표.

    방문 세션 토큰으로 축제만 확인하고 세션 자체는 저장하지 않는다 — 어떤 세션이 고령으로
    추정됐는지가 남으면 "수집하지 않는다"는 ESG-G-08 규칙이 사실상 깨진다. 남는 것은
    축제·이벤트 종류·모델 버전·시각뿐이라, 지표는 건수 비율로만 계산된다.

    카메라 제안이 꺼진 축제에서도 MANUAL_LARGE_TEXT는 기록한다 — 중지 스위치를 내린 뒤
    수동 전환만으로 접근성 이용이 유지되는지 확인해야 하기 때문이다(ESG-G-08 완료 기준).
    """
    connection.execute(
        "INSERT INTO kiosk_assist_events(festival_id,event_type,model_version,result)\n        VALUES(%s,%s,%s,%s)",
        (visitor["festival_id"], body.event_type, body.model_version, body.result),
    )
    return Response(status_code=204)


@router.get("/visitor/privacy")
def privacy_notice(request: Request, visitor: Visitor, connection: Db, response: Response):
    """OPS-11 항목별 수집 근거·보유기간과 현재 동의 상태."""
    session = session_consents(connection, (visitor["id"],))
    return success(
        request,
        {
            "items": CONSENT_ITEMS,
            "consents": session["consents"],
            "retentionPolicy": RETENTION_POLICY,
        },
    )


@router.patch("/visitor/privacy/consents")
def update_consents(
    body: ConsentPatch, request: Request, visitor: Visitor, connection: Db, response: Response
):
    """항목별 동의·철회. 필수 항목은 철회 대상이 아니고, 철회는 즉시 해당 데이터에 반영된다."""
    unknown = set(body.consents) - {item["key"] for item in CONSENT_ITEMS}
    if unknown:
        raise bad_request(
            "UNKNOWN_CONSENT_ITEM", f"정의되지 않은 수집 항목입니다: {', '.join(sorted(unknown))}"
        )
    locked = {
        key for key, granted in body.consents.items() if not granted and key not in WITHDRAWABLE
    }
    if locked:
        raise bad_request(
            "CONSENT_REQUIRED",
            "서비스 제공에 필요한 항목은 철회할 수 없습니다. 이용을 중단하려면 방문 세션을 종료해 주세요.",
        )
    row = one(
        connection,
        "UPDATE visitor_sessions SET consents=consents||%s WHERE id=%s RETURNING consents",
        (jsonb(body.consents), visitor["id"]),
    )
    purged = {}
    if body.consents.get("aiLog") is False:
        purged["aiLog"] = delete_ai_logs(connection, visitor["id"])
    return success(request, {"consents": row["consents"], "purged": purged})


@router.get("/visitor/privacy/requests")
def my_privacy_requests(request: Request, visitor: Visitor, connection: Db, response: Response):
    return success(
        request,
        all_rows(
            connection,
            "SELECT id,request_type,status,detail,result,created_at,handled_at\n        FROM privacy_requests WHERE visitor_session_id=%s ORDER BY created_at DESC",
            (visitor["id"],),
        ),
    )


@router.post("/visitor/privacy/requests", status_code=201)
def create_privacy_request(
    body: PrivacyRequestIn, request: Request, visitor: Visitor, connection: Db, response: Response
):
    """열람·삭제 요구 접수.

    로그인 수단이 없으므로 본인확인은 요청에 실린 VIS-11 식별자(방문 세션 토큰)로 갈음한다.
    익명 설문 응답은 제출 이후 응답자를 특정할 수 없어 대상에서 제외된다(수집 화면에 사전 고지).
    """
    if one(
        connection,
        "SELECT 1 FROM privacy_requests WHERE visitor_session_id=%s AND request_type=%s\n        AND status IN ('RECEIVED','IN_PROGRESS')",
        (visitor["id"], body.request_type),
    ):
        raise conflict("DUPLICATE_ACTION", "같은 유형의 요구가 이미 처리 중입니다.")
    row = one(
        connection,
        "INSERT INTO privacy_requests(festival_id,visitor_session_id,request_type,detail)\n        VALUES(%s,%s,%s,%s) RETURNING id,request_type,status,detail,created_at",
        (visitor["festival_id"], visitor["id"], body.request_type, body.detail),
    )
    return success(
        request, {**row, "excluded": ["설문 응답(익명 처리되어 응답자를 특정할 수 없습니다)"]}
    )


@router.post("/visitor/surveys/{survey_id}/responses", status_code=201)
def submit_survey(
    survey_id: str,
    body: SurveyResponseIn,
    request: Request,
    visitor: Visitor,
    connection: Db,
    response: Response,
):
    survey = found(
        one(
            connection,
            "SELECT * FROM surveys WHERE id=%s AND festival_id=%s AND status='ACTIVE'\n        AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>now())",
            (survey_id, visitor["festival_id"]),
        ),
        "참여 가능한 설문을 찾을 수 없습니다.",
    )
    questions = all_rows(
        connection, "SELECT id,required FROM survey_questions WHERE survey_id=%s", (survey_id,)
    )
    allowed = {str(question["id"]) for question in questions}
    submitted = {answer.question_id for answer in body.answers}
    if not submitted <= allowed:
        raise bad_request("INVALID_QUESTION", "설문에 속하지 않은 질문이 포함되어 있습니다.")
    if any(
        (question["required"] and str(question["id"]) not in submitted for question in questions)
    ):
        raise bad_request("REQUIRED_ANSWER_MISSING", "필수 질문에 답변해 주세요.")
    try:
        row = one(
            connection,
            "INSERT INTO survey_responses(survey_id,visitor_session_id) VALUES(%s,%s) RETURNING id,created_at",
            (survey_id, visitor["id"] if survey["prevent_duplicates"] else None),
        )
        for answer in body.answers:
            connection.execute(
                "INSERT INTO survey_answers(response_id,question_id,value) VALUES(%s,%s,%s)",
                (row["id"], answer.question_id, jsonb(answer.value)),
            )
        return success(request, row)
    except UniqueViolation as error:
        raise conflict("DUPLICATE_ACTION", "이미 이 설문에 응답했습니다.") from error


@router.post("/visitor/complaints", status_code=201)
def submit_complaint(
    body: ComplaintIn, request: Request, visitor: Visitor, connection: Db, response: Response
):
    title = f"[{body.category}] {body.title}" if body.category else body.title
    analysis = classify_issue(f"{title} {body.description}")
    priority = "HIGH" if analysis["urgent"] else "NORMAL"
    row = one(
        connection,
        "INSERT INTO ops_tickets(festival_id,ticket_type,title,description,priority)\n        VALUES(%s,'COMPLAINT',%s,%s,%s) RETURNING id,status,priority,created_at",
        (visitor["festival_id"], title, body.description, priority),
    )
    return success(request, row)


@router.post("/visitor/course-plans", status_code=201)
def create_course_plan(
    body: CoursePlanIn, request: Request, visitor: Visitor, connection: Db, response: Response
):
    consents = session_consents(connection, (visitor["id"],))["consents"]
    if consents.get("location") is False:
        body = body.model_copy(update={"area_id": None})
    required_accessibility = {
        key: True for key, value in body.accessibility.items() if value is True
    }
    sessions = query_course_candidates(
        connection,
        visitor["festival_id"],
        body.starts_at or datetime.now(UTC),
        body.excluded_program_ids,
        interests=body.interests,
        area_id=body.area_id,
        accessibility=required_accessibility,
    )
    selected = found(
        select_course(sessions, body.duration_min, body.starts_at),
        "조건에 맞는 운영 중 프로그램을 찾을 수 없습니다.",
    )
    plan = one(
        connection,
        "INSERT INTO course_plans(visitor_session_id,input_preferences,expected_duration_min) VALUES(%s,%s,%s) RETURNING *",
        (visitor["id"], jsonb(body.model_dump()), body.duration_min),
    )
    items = []
    for sequence, session in enumerate(selected, 1):
        item = one(
            connection,
            "INSERT INTO course_items(course_plan_id,program_session_id,sequence_no,recommendation_reason)\n            VALUES(%s,%s,%s,%s) RETURNING *",
            (
                plan["id"],
                session["id"],
                sequence,
                f"{session['category']} 관심사와 운영 시간을 반영했습니다.",
            ),
        )
        items.append({**item, "program": session})
    return success(request, {**plan, "items": items})


@router.post("/visitor/ai/conversations", status_code=201)
def start_conversation(
    body: ConversationIn, request: Request, visitor: Visitor, connection: Db, response: Response
):
    if body.festival_code:
        festival = one(connection, "SELECT id FROM festivals WHERE code=%s", (body.festival_code,))
        if not festival or str(festival["id"]) != str(visitor["festival_id"]):
            raise bad_request("FESTIVAL_SESSION_MISMATCH", "방문 세션과 축제가 일치하지 않습니다.")
    row = one(
        connection,
        "INSERT INTO ai_conversations(festival_id,visitor_session_id,language) VALUES(%s,%s,%s) RETURNING id,language,created_at",
        (visitor["festival_id"], visitor["id"], body.language),
    )
    return success(request, row)


@router.post("/visitor/ai/conversations/{conversation_id}/messages")
def send_message(
    conversation_id: str,
    body: MessageIn,
    request: Request,
    visitor: Visitor,
    connection: Db,
    response: Response,
):
    owned_conversation(connection, conversation_id, visitor["id"])
    if not is_safe_question(body.message):
        fallback = {"type": "HELP_DESK"}
        row = one(
            connection,
            "INSERT INTO ai_messages(conversation_id,question,answer,safety_status,fallback,context)\n            VALUES(%s,%s,%s,'BLOCKED',%s,%s) RETURNING *",
            (
                conversation_id,
                body.message,
                "보안 또는 개인정보와 관련된 요청에는 답변할 수 없습니다.",
                jsonb(fallback),
                jsonb(body.context),
            ),
        )
        return success(
            request,
            {
                "messageId": row["id"],
                "answer": row["answer"],
                "safetyStatus": "BLOCKED",
                "sources": [],
                "fallback": fallback,
                "externalAiUsed": False,
            },
        )
    patterns = [f"%{term}%" for term in search_terms(body.message)]
    sources = (
        all_rows(
            connection,
            "SELECT content_version_id,body,language,content_type,resource_type,slug,updated_at,festival_code\n        FROM (SELECT cv.id AS content_version_id,cv.body,cv.language,ci.content_type,ci.resource_type,\n                ci.slug,ci.updated_at,f.code AS festival_code,\n                coalesce(cv.body->>'title','') AS title,\n                coalesce(cv.body->>'title','') || ' ' || coalesce(cv.body->>'summary','') || ' ' ||\n                coalesce(cv.body->>'description','') || ' ' || coalesce(cv.body->>'text','') AS haystack\n              FROM content_items ci\n              JOIN content_versions cv ON cv.id=ci.published_version_id JOIN festivals f ON f.id=ci.festival_id\n              WHERE ci.festival_id=%(festival_id)s AND ci.lifecycle_status='PUBLISHED' AND cv.status='APPROVED') candidates\n        WHERE haystack ILIKE ANY(%(patterns)s)\n        ORDER BY (SELECT count(*) FROM unnest(%(patterns)s::text[]) pattern WHERE haystack ILIKE pattern) DESC,\n                 (SELECT count(*) FROM unnest(%(patterns)s::text[]) pattern WHERE title ILIKE pattern) DESC,\n                 updated_at DESC, slug LIMIT 3",
            {"festival_id": visitor["festival_id"], "patterns": patterns},
        )
        if patterns
        else []
    )
    allowed = bool(sources)
    excerpts = [
        source["body"].get("summary")
        or source["body"].get("description")
        or source["body"].get("title")
        for source in sources
    ]
    festival_context = build_festival_context(
        load_festival_context_rows(connection, visitor["festival_id"])
    )
    with connection.external_io():
        generated = ai.answer_with_festival_context(body.message, festival_context)
        freshness_at = festival_context["source_updated_at"]
        if not generated and allowed:
            generated = ai.grounded_answer(body.message, sources)
            freshness_at = sources[0]["updated_at"]
    if not one(
        connection,
        "SELECT id FROM visitor_sessions WHERE id=%s AND festival_id=%s AND ended_at IS NULL AND expires_at>now() FOR SHARE",
        (visitor["id"], visitor["festival_id"]),
    ):
        raise unauthorized("TOKEN_EXPIRED", "방문 세션이 만료되었거나 유효하지 않습니다.")
    owned_conversation(connection, conversation_id, visitor["id"])
    if generated:
        answer = generated
        allowed = True
        fallback = None
    else:
        answer = (
            "\n\n".join(filter(None, excerpts))
            if allowed
            else "승인된 축제 정보에서 충분한 근거를 찾지 못했습니다."
        )
        fallback = (
            None
            if allowed
            else {
                "type": "HELP_DESK",
                "message": "현장 안내데스크 또는 공식 연락처를 이용해 주세요.",
            }
        )
        freshness_at = sources[0]["updated_at"] if sources else None
    row = one(
        connection,
        "INSERT INTO ai_messages(conversation_id,question,answer,safety_status,freshness_at,fallback,context)\n        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
        (
            conversation_id,
            body.message,
            answer,
            "ALLOWED" if allowed else "INSUFFICIENT_GROUNDING",
            freshness_at,
            jsonb(fallback) if fallback else None,
            jsonb(body.context),
        ),
    )
    response_sources = []
    for rank, source in enumerate(sources, 1):
        connection.execute(
            "INSERT INTO ai_message_sources(message_id,content_version_id,rank) VALUES(%s,%s,%s)",
            (row["id"], source["content_version_id"], rank),
        )
        response_sources.append(
            {
                "contentVersionId": source["content_version_id"],
                "title": source["body"].get("title") or source["slug"],
                "resourceType": source["content_type"],
                "resourceUrl": f"/public/festivals/{source['festival_code']}/programs/{source['slug']}"
                if source["resource_type"] == "PROGRAM"
                else f"/public/festivals/{source['festival_code']}",
                "rank": rank,
            }
        )
    return success(
        request,
        {
            "messageId": row["id"],
            "answer": row["answer"],
            "safetyStatus": row["safety_status"],
            "freshnessAt": row["freshness_at"],
            "sources": response_sources,
            "fallback": fallback,
            "externalAiUsed": generated is not None,
        },
    )


@router.get("/visitor/ai/conversations/{conversation_id}/messages")
def message_history(
    conversation_id: str, request: Request, visitor: Visitor, connection: Db, response: Response
):
    owned_conversation(connection, conversation_id, visitor["id"])
    rows = all_rows(
        connection,
        "SELECT m.id,m.question,m.answer,m.safety_status,m.freshness_at,m.fallback,m.created_at,\n        coalesce(jsonb_agg(jsonb_build_object('contentVersionId',s.content_version_id,'rank',s.rank) ORDER BY s.rank)\n          FILTER(WHERE s.content_version_id IS NOT NULL),'[]') AS sources FROM ai_messages m\n        LEFT JOIN ai_message_sources s ON s.message_id=m.id WHERE m.conversation_id=%s GROUP BY m.id ORDER BY m.created_at",
        (conversation_id,),
    )
    return success(request, rows)


@router.post("/visitor/ai/messages/{message_id}/reports", status_code=201)
def report_message(
    message_id: str,
    body: ReportMessageIn,
    request: Request,
    visitor: Visitor,
    connection: Db,
    response: Response,
):
    found(
        one(
            connection,
            "SELECT m.id FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id\n        WHERE m.id=%s AND c.visitor_session_id=%s",
            (message_id, visitor["id"]),
        ),
        "메시지를 찾을 수 없습니다.",
    )
    row = one(
        connection,
        "INSERT INTO ai_message_reports(message_id,visitor_session_id,reason,detail)\n        VALUES(%s,%s,%s,%s) RETURNING id,status,created_at",
        (message_id, visitor["id"], body.reason, body.detail),
    )
    return success(request, row)
