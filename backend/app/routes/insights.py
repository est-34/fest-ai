from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response

from app import ai
from app.db import all_rows, jsonb, one
from app.deps import Db, Scope
from app.domain import recommendation_bias, risk_brief, score_business
from app.errors import bad_request
from app.http import success
from app.routes.public import published_festival

RECOMMENDATION_POLICY = "biz-rec-v1"
SCHEDULE_CHANGE_HOURS = 24
SPONSORED_LIMIT = 3
SURGE_LOOKBACK_MINUTES = 30
SURGE_WINDOW_MINUTES = 10
router = APIRouter(tags=["insights"])


@router.get("/admin/festivals/{festival_id}/dashboard")
def dashboard(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    area_id: Annotated[str | None, Query(alias="areaId")] = None,
    time_from: Annotated[datetime | None, Query(alias="timeFrom")] = None,
    time_to: Annotated[datetime | None, Query(alias="timeTo")] = None,
):
    filters = {
        "festival_id": festival_id,
        "area_id": area_id,
        "time_from": time_from,
        "time_to": time_to,
    }
    stats = one(
        connection,
        "SELECT\n        (SELECT count(*) FROM visitor_sessions WHERE festival_id=%(festival_id)s\n           AND (%(time_from)s::timestamptz IS NULL OR created_at>=%(time_from)s)\n           AND (%(time_to)s::timestamptz IS NULL OR created_at<=%(time_to)s))::int AS visitors,\n        (SELECT count(*) FROM bookings b JOIN program_sessions ps ON ps.id=b.program_session_id\n           WHERE b.festival_id=%(festival_id)s AND b.status IN ('CONFIRMED','WAITING','CALLED')\n           AND (%(area_id)s::uuid IS NULL OR ps.area_id=%(area_id)s)\n           AND (%(time_from)s::timestamptz IS NULL OR b.created_at>=%(time_from)s)\n           AND (%(time_to)s::timestamptz IS NULL OR b.created_at<=%(time_to)s))::int AS active_bookings,\n        (SELECT count(*) FROM ops_tickets WHERE festival_id=%(festival_id)s AND status NOT IN ('RESOLVED','CLOSED')\n           AND (%(area_id)s::uuid IS NULL OR area_id=%(area_id)s)\n           AND (%(time_from)s::timestamptz IS NULL OR created_at>=%(time_from)s)\n           AND (%(time_to)s::timestamptz IS NULL OR created_at<=%(time_to)s))::int AS open_tickets,\n        (SELECT count(DISTINCT fb.id) FROM festival_businesses fb LEFT JOIN booths bo ON bo.festival_business_id=fb.id\n           WHERE fb.festival_id=%(festival_id)s AND fb.participation_status='APPROVED'\n           AND (%(area_id)s::uuid IS NULL OR bo.area_id=%(area_id)s))::int AS approved_businesses,\n        (SELECT count(*) FROM coupon_issues ci JOIN coupons c ON c.id=ci.coupon_id JOIN festival_businesses fb ON fb.id=c.festival_business_id\n           WHERE fb.festival_id=%(festival_id)s\n           AND (%(time_from)s::timestamptz IS NULL OR ci.issued_at>=%(time_from)s)\n           AND (%(time_to)s::timestamptz IS NULL OR ci.issued_at<=%(time_to)s))::int AS coupon_issues,\n        (SELECT coalesce(sum(pl.points_delta),0)::int FROM point_ledger pl JOIN visitor_sessions vs ON vs.id=pl.visitor_session_id\n           WHERE vs.festival_id=%(festival_id)s\n           AND (%(time_from)s::timestamptz IS NULL OR pl.created_at>=%(time_from)s)\n           AND (%(time_to)s::timestamptz IS NULL OR pl.created_at<=%(time_to)s)) AS points_issued",
        filters,
    )
    crowd = all_rows(
        connection,
        "SELECT DISTINCT ON (cs.area_id) cs.area_id,a.name,cs.crowd_level,cs.people_count,\n        cs.estimated_wait_min,cs.captured_at,cs.expires_at,(cs.expires_at<=now()) AS stale\n        FROM crowd_snapshots cs JOIN festival_areas a ON a.id=cs.area_id WHERE cs.festival_id=%(festival_id)s\n        AND (%(area_id)s::uuid IS NULL OR cs.area_id=%(area_id)s)\n        AND (%(time_from)s::timestamptz IS NULL OR cs.captured_at>=%(time_from)s)\n        AND (%(time_to)s::timestamptz IS NULL OR cs.captured_at<=%(time_to)s)\n        ORDER BY cs.area_id,cs.captured_at DESC",
        filters,
    )
    languages = all_rows(
        connection,
        "SELECT language,count(*)::int AS sessions,\n        count(*) FILTER(WHERE accessibility_preferences->>'languageSource'='AUTO')::int AS auto_switched,\n        count(*) FILTER(WHERE accessibility_preferences->>'visitorMode'='kiosk')::int AS kiosk_sessions\n        FROM visitor_sessions WHERE festival_id=%(festival_id)s\n        AND (%(time_from)s::timestamptz IS NULL OR created_at>=%(time_from)s)\n        AND (%(time_to)s::timestamptz IS NULL OR created_at<=%(time_to)s)\n        GROUP BY language ORDER BY sessions DESC,language",
        filters,
    )
    return success(
        request,
        {
            "stats": stats,
            "crowd": crowd,
            "languages": languages,
            "updatedAt": max((row["captured_at"] for row in crowd), default=None),
            "sources": [
                "visitor_sessions",
                "bookings",
                "ops_tickets",
                "crowd_snapshots",
                "coupon_issues",
                "point_ledger",
            ],
            "filters": {"areaId": area_id, "timeFrom": time_from, "timeTo": time_to},
        },
    )


@router.get("/admin/festivals/{festival_id}/risk-brief")
def admin_risk_brief(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    include_resolved: bool = False,
):
    tickets = all_rows(
        connection,
        "SELECT CASE WHEN ticket_type='COMPLAINT' THEN 'unresolved_safety_complaints' ELSE 'safety_incidents' END AS type,\n        count(*)::int AS value,CASE WHEN ticket_type='COMPLAINT' THEN 3 ELSE 2 END AS threshold,\n        max(updated_at) AS source_updated_at FROM ops_tickets\n        WHERE festival_id=%s AND priority IN ('HIGH','EMERGENCY') AND (%s OR status NOT IN ('RESOLVED','CLOSED'))\n        GROUP BY ticket_type",
        (festival_id, include_resolved),
    )
    crowding = all_rows(
        connection,
        "WITH latest AS (SELECT DISTINCT ON (area_id) area_id,crowd_level,captured_at\n        FROM crowd_snapshots WHERE festival_id=%s AND expires_at>now() ORDER BY area_id,captured_at DESC)\n        SELECT 'crowding' AS type,round(100.0*count(*) FILTER (WHERE crowd_level IN ('BUSY','FULL'))/count(*))::int AS value,\n        50 AS threshold,max(captured_at) AS source_updated_at FROM latest HAVING count(*)>0",
        (festival_id,),
    )
    staffing = all_rows(
        connection,
        "SELECT 'staffing_gap' AS type,count(*)::int AS value,1 AS threshold,max(a.updated_at) AS source_updated_at\n        FROM festival_areas a WHERE a.festival_id=%s AND a.status='ACTIVE'\n          AND NOT EXISTS(SELECT 1 FROM staff_assignments sa WHERE sa.area_id=a.id AND sa.starts_at<=now() AND sa.ends_at>now())\n        HAVING count(*)>0",
        (festival_id,),
    )
    schedule = all_rows(
        connection,
        "SELECT 'schedule_change' AS type,count(*)::int AS value,0 AS threshold,max(updated_at) AS source_updated_at\n        FROM program_sessions WHERE festival_id=%s AND updated_at>created_at+interval '1 minute'\n          AND updated_at>now()-make_interval(hours => %s)\n        HAVING count(*)>0",
        (festival_id, SCHEDULE_CHANGE_HOURS),
    )
    surge = all_rows(
        connection,
        "WITH ranked AS (\n          SELECT area_id,crowd_level,captured_at,\n                 lag(crowd_level) OVER (PARTITION BY area_id ORDER BY captured_at) AS previous_level,\n                 lag(captured_at) OVER (PARTITION BY area_id ORDER BY captured_at) AS previous_at\n          FROM crowd_snapshots\n          WHERE festival_id=%(festival_id)s AND captured_at>now()-make_interval(mins => %(surge_lookback_minutes)s)\n        ), leveled AS (\n          SELECT area_id,captured_at,previous_at,\n                 CASE crowd_level WHEN 'QUIET' THEN 0 WHEN 'MODERATE' THEN 1 WHEN 'BUSY' THEN 2 WHEN 'FULL' THEN 3 END AS level,\n                 CASE previous_level WHEN 'QUIET' THEN 0 WHEN 'MODERATE' THEN 1 WHEN 'BUSY' THEN 2 WHEN 'FULL' THEN 3 END AS previous_level_rank\n          FROM ranked WHERE previous_at IS NOT NULL\n        ), surged AS (\n          SELECT area_id,captured_at,level-previous_level_rank AS jump FROM leveled\n          WHERE captured_at<=previous_at+make_interval(mins => %(surge_window_minutes)s) AND level-previous_level_rank>=2\n        )\n        SELECT 'abnormal_crowd_surge' AS type,max(jump)::int AS value,2 AS threshold,max(s.captured_at) AS source_updated_at,\n               a.name AS area_name,s.area_id::text AS area_id,%(surge_window_minutes)s AS window_minutes\n        FROM surged s JOIN festival_areas a ON a.id=s.area_id GROUP BY a.name,s.area_id",
        {
            "festival_id": festival_id,
            "surge_lookback_minutes": SURGE_LOOKBACK_MINUTES,
            "surge_window_minutes": SURGE_WINDOW_MINUTES,
        },
    )
    signals = crowding + tickets + staffing + schedule + surge
    brief = risk_brief(signals)
    with connection.external_io():
        summary = ai.briefing(ai.RISK_INSTRUCTION, brief["reasons"]) if signals else None
    return success(
        request,
        {
            **brief,
            "festival_id": festival_id,
            "summary": summary or brief["summary"],
            "external_ai_used": summary is not None,
            "source_updated_at": max(
                (signal["source_updated_at"] for signal in signals), default=None
            ),
            "include_resolved": include_resolved,
        },
    )


@router.get("/admin/festivals/{festival_id}/recommendation-bias")
def admin_recommendation_bias(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    window_days: Annotated[int, Query(ge=1, le=90)] = 7,
    max_business_share: Annotated[float, Query(gt=0, le=1)] = 0.6,
    max_category_share: Annotated[float, Query(gt=0, le=1)] = 0.75,
):
    events = all_rows(
        connection,
        "SELECT response_snapshot FROM business_recommendation_events\n        WHERE festival_id=%s AND created_at>=now()-make_interval(days => %s) ORDER BY created_at DESC",
        (festival_id, window_days),
    )
    audit = recommendation_bias(events, max_business_share, max_category_share)
    return success(request, {**audit, "festival_id": festival_id, "window_days": window_days})


@router.get("/public/festivals/{festival_code}/business-recommendations")
def business_recommendations(
    festival_code: str,
    request: Request,
    connection: Db,
    response: Response,
    latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    category: str | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    accessibility_required: bool = False,
):
    if (latitude is None) != (longitude is None):
        raise bad_request("VALIDATION_ERROR", "latitude와 longitude는 함께 입력해야 합니다.")
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        "SELECT DISTINCT ON (fb.id) fb.id,b.name,fb.category,fb.is_sponsored,fb.esg_participating,\n        bo.area_id,a.name AS area_name,a.latitude,a.longitude,\n        EXISTS(SELECT 1 FROM coupons c WHERE c.festival_business_id=fb.id AND c.status='ACTIVE'\n               AND c.valid_from<=now() AND c.valid_until>now()) AS coupon_available\n        FROM festival_businesses fb JOIN businesses b ON b.id=fb.business_id\n        LEFT JOIN booths bo ON bo.festival_business_id=fb.id AND bo.status='ACTIVE'\n        LEFT JOIN festival_areas a ON a.id=bo.area_id\n        WHERE fb.festival_id=%(festival_id)s AND fb.participation_status='APPROVED' AND b.status='ACTIVE'\n          AND (%(category)s::text IS NULL OR fb.category=%(category)s)\n          AND (NOT %(accessibility_required)s OR fb.accessibility @> '{\"wheelchair\": true}')\n        ORDER BY fb.id,bo.booth_no",
        {
            "festival_id": festival["id"],
            "category": category,
            "accessibility_required": accessibility_required,
        },
    )
    scored = sorted(
        (score_business(row, latitude, longitude, category) for row in rows),
        key=lambda item: (-item["score"], item["business_id"]),
    )
    result = {
        "festival_id": str(festival["id"]),
        "items": [item for item in scored if not item["is_sponsored"]][:limit],
        "sponsored_items": [item for item in scored if item["is_sponsored"]][
            : min(limit, SPONSORED_LIMIT)
        ],
        "recommendation_policy_version": RECOMMENDATION_POLICY,
    }
    connection.execute(
        "INSERT INTO business_recommendation_events(festival_id,request_snapshot,response_snapshot,policy_version)\n        VALUES(%s,%s,%s,%s)",
        (
            festival["id"],
            jsonb(
                {
                    "latitude": latitude,
                    "longitude": longitude,
                    "category": category,
                    "limit": limit,
                    "accessibility_required": accessibility_required,
                }
            ),
            jsonb(result),
            RECOMMENDATION_POLICY,
        ),
    )
    return success(request, result)
