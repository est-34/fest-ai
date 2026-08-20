"""OPS-11 개인정보 동의·파기·열람과 VIS-11 식별자 재발급 판정."""

import uuid
from typing import Any

from app.config import settings
from app.db import all_rows, one
from app.http import audit, client_ip
from app.security import device_key

CONSENT_ITEMS: list[dict[str, Any]] = [
    {
        "key": "identifier",
        "label": "방문객 익명 식별자",
        "featureId": "VIS-11",
        "withdrawable": False,
        "basis": "예약·쿠폰·포인트의 1인당 한도와 중복 발급을 판정하기 위해 필요합니다.",
        "retention": "축제 종료 후 30일",
    },
    {
        "key": "location",
        "label": "코스·상권 추천 위치",
        "featureId": "VIS-03·BIZ-03",
        "withdrawable": True,
        "basis": "현재 위치 주변의 코스와 참여업체를 추천하는 데만 사용합니다.",
        "retention": "추천 생성 즉시 파기(확인자료만 6개월 보관)",
    },
    {
        "key": "aiLog",
        "label": "AI 질의·응답 기록",
        "featureId": "AI-03",
        "withdrawable": True,
        "basis": "잘못된 답변 신고와 안전 검수에 사용합니다.",
        "retention": "90일",
    },
    {
        "key": "survey",
        "label": "설문 응답",
        "featureId": "VIS-10",
        "withdrawable": False,
        "basis": "익명으로 수집해 만족도 집계와 결과 보고서에 사용합니다.",
        "retention": "축제 종료 후 1년",
        "notice": "설문 응답은 제출 이후 응답자를 식별할 수 없어 열람·삭제 요구 대상에서 제외됩니다.",
    },
]
WITHDRAWABLE = {item["key"] for item in CONSENT_ITEMS if item["withdrawable"]}
RETENTION_POLICY: list[dict[str, str]] = [
    {"key": "AI_LOG", "label": "AI 질의·응답 로그", "featureId": "AI-03", "retention": "90일", "mode": "AUTO"},
    {"key": "SURVEY_RESPONSE", "label": "설문 응답", "featureId": "VIS-10", "retention": "축제 종료 후 1년", "mode": "AUTO"},
    {"key": "BUSINESS_SALES", "label": "업체 매출 데이터", "featureId": "BIZ-04", "retention": "축제 종료 후 1년(동의 철회 시 즉시)", "mode": "AUTO"},
    {"key": "VISITOR_SESSION", "label": "방문객 익명 식별자", "featureId": "VIS-11", "retention": "축제 종료 후 30일", "mode": "AUTO"},
    {"key": "LOCATION_RECORD", "label": "개인위치정보 확인자료", "featureId": "VIS-03·BIZ-03", "retention": "6개월", "mode": "AUTO"},
    {"key": "MERCHANT_ACCOUNT", "label": "상인 계정", "featureId": "BIZ-05", "retention": "비활성화 후 1년", "mode": "AUTO"},
    {"key": "BOOKING_CONTACT", "label": "예약 최소 연락정보", "featureId": "VIS-06", "retention": "해당 회차 종료 후 7일", "mode": "NOT_COLLECTED"},
    {"key": "KIOSK_CAMERA_FRAME", "label": "키오스크 얼굴 검출 프레임", "featureId": "KIOSK-A11Y-01·ESG-G-08", "retention": "기기 내 분석 직후 폐기(서버 미수집)", "mode": "NOT_COLLECTED"},
    {"key": "AUDIT_LOG", "label": "감사 로그", "featureId": "OPS-09", "retention": "2년", "mode": "MANUAL"},
]
ANONYMIZE_ON_SESSION_PURGE = ("survey_responses", "business_events")


def delete_rows(
    connection, table: str, ids: list, path: frozenset[str] = frozenset()
) -> int:
    if not ids:
        return 0
    children = all_rows(
        connection,
        """SELECT c.conrelid::regclass::text AS table_name,a.attname AS column_name
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
        WHERE c.contype='f' AND c.confrelid=%s::regclass AND c.conrelid<>c.confrelid""",
        (table,),
    )
    for child in children:
        child_table, column = child["table_name"], child["column_name"]
        if child_table in path or child_table == table:
            continue
        has_id = one(
            connection,
            """SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name=%s AND column_name='id'""",
            (child_table,),
        )
        if has_id:
            child_ids = [
                row["id"]
                for row in all_rows(
                    connection,
                    f"SELECT id FROM {child_table} WHERE {column}=ANY(%s)",
                    (ids,),
                )
            ]
            delete_rows(connection, child_table, child_ids, path | {table})
        else:
            connection.execute(
                f"DELETE FROM {child_table} WHERE {column}=ANY(%s)", (ids,)
            )
    return connection.execute(f"DELETE FROM {table} WHERE id=ANY(%s)", (ids,)).rowcount


def delete_ai_logs(connection, visitor_id) -> int:
    rows = all_rows(
        connection,
        "SELECT id FROM ai_conversations WHERE visitor_session_id=%s",
        (visitor_id,),
    )
    return delete_rows(connection, "ai_conversations", [row["id"] for row in rows])


def purge_sessions(connection, *, visitor_id=None, expired_days: int | None = None) -> int:
    if visitor_id is not None:
        where, params = "id=%s", (visitor_id,)
    elif expired_days is not None:
        where, params = "expires_at<now()-make_interval(days => %s)", (expired_days,)
    else:
        where, params = (
            """EXISTS(SELECT 1 FROM festivals f
            WHERE f.id=visitor_sessions.festival_id AND f.ends_at<now()-interval '30 days')""",
            (),
        )
    ids = [
        row["id"]
        for row in all_rows(connection, f"SELECT id FROM visitor_sessions WHERE {where}", params)
    ]
    if not ids:
        return 0
    for table in ANONYMIZE_ON_SESSION_PURGE:
        connection.execute(
            f"UPDATE {table} SET visitor_session_id=NULL WHERE visitor_session_id=ANY(%s)",
            (ids,),
        )
    return delete_rows(connection, "visitor_sessions", ids)


def purge_personal_data(connection) -> dict[str, int]:
    counts: dict[str, int] = {}
    counts["AI_LOG"] = delete_rows(
        connection,
        "ai_conversations",
        [
            row["id"]
            for row in all_rows(
                connection,
                "SELECT id FROM ai_conversations WHERE created_at<now()-interval '90 days'",
            )
        ],
    )
    counts["SURVEY_RESPONSE"] = delete_rows(
        connection,
        "survey_responses",
        [
            row["id"]
            for row in all_rows(
                connection,
                """SELECT id FROM survey_responses
                WHERE EXISTS(SELECT 1 FROM surveys s JOIN festivals f ON f.id=s.festival_id
                WHERE s.id=survey_responses.survey_id AND f.ends_at<now()-interval '365 days')""",
            )
        ],
    )
    counts["BUSINESS_SALES"] = connection.execute(
        """DELETE FROM business_events be
        WHERE be.event_type='SALE' AND EXISTS(SELECT 1 FROM festival_businesses fb JOIN festivals f ON f.id=fb.festival_id
          WHERE fb.id=be.festival_business_id AND (NOT fb.sales_consent OR f.ends_at<now()-interval '365 days'))"""
    ).rowcount
    counts["VISITOR_SESSION"] = purge_sessions(connection)
    counts["LOCATION_RECORD"] = connection.execute(
        "DELETE FROM business_recommendation_events WHERE created_at<now()-make_interval(days => %s)",
        (settings.recommendation_event_retention_days,),
    ).rowcount
    counts["MERCHANT_ACCOUNT"] = connection.execute(
        """UPDATE users u
        SET email='purged-'||u.id||'@invalid',name='(파기된 계정)',password_hash='',status='PURGED'
        WHERE u.status<>'PURGED' AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id
          AND m.role='MERCHANT' AND m.status='INACTIVE' AND m.deactivated_at<now()-interval '365 days')
          AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.status='ACTIVE')"""
    ).rowcount
    if any(counts.values()):
        audit(
            connection,
            festival_id=None,
            actor_id=None,
            action="PURGE",
            resource_type="PERSONAL_DATA",
            resource_id=None,
            request_id=f"job_{uuid.uuid4()}",
            after_data=counts,
        )
    return counts


def record_identity(connection, festival_id, session_id, request) -> dict:
    key = device_key(
        request.headers.get("User-Agent", ""),
        client_ip(request),
        settings.jwt_secret,
    )
    prior = one(
        connection,
        """SELECT count(*)::int AS count FROM visitor_identity_events
        WHERE festival_id=%s AND device_key=%s""",
        (festival_id, key),
    )["count"]
    event_type = "REISSUED" if prior else "ISSUED"
    connection.execute(
        """INSERT INTO visitor_identity_events(festival_id,visitor_session_id,device_key,event_type,prior_session_count)
        VALUES(%s,%s,%s,%s,%s)""",
        (festival_id, session_id, key, event_type, prior),
    )
    return {"eventType": event_type, "priorSessionCount": prior}
