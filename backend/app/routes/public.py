from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response

from app import tokens
from app.config import settings
from app.db import all_rows, jsonb, one, safety_facility_order
from app.deps import Db
from app.domain import supported_language
from app.errors import found
from app.http import active_area, cache_public, success
from app.privacy import record_identity
from app.schemas import VisitorSessionIn


def query_public_programs(
    connection,
    festival_id,
    language,
    default_language,
    limit,
    *,
    category,
    area_id,
    status,
    selected_date,
):
    values: list = [festival_id, language, default_language]
    clauses = [
        "p.festival_id=%s",
        "p.status='PUBLISHED'",
        "ci.lifecycle_status='PUBLISHED'",
        "cv.language IN (%s,%s)",
    ]
    for clause, value in (
        ("p.category=%s", category),
        ("ps.area_id=%s", area_id),
        ("ps.status=%s", status),
        ("(ps.starts_at AT TIME ZONE f.timezone)::date=%s", selected_date),
    ):
        if value:
            clauses.append(clause)
            values.append(value)
    params = [*values, limit]
    return all_rows(
        connection,
        f"SELECT p.id,p.slug,p.title,p.summary,p.category,p.accessibility,p.updated_at,cv.language,\n                    ci.updated_at AS published_at,\n                    jsonb_agg(DISTINCT jsonb_build_object('id',ps.id,'startsAt',ps.starts_at,'endsAt',ps.ends_at,\n                      'capacity',ps.capacity,'status',ps.status,'area',jsonb_build_object('id',a.id,'name',a.name))) AS sessions\n             FROM programs p JOIN festivals f ON f.id=p.festival_id JOIN program_sessions ps ON ps.program_id=p.id\n             JOIN festival_areas a ON a.id=ps.area_id\n             JOIN content_items ci ON ci.festival_id=p.festival_id AND ci.resource_type='PROGRAM' AND ci.resource_id=p.id\n             JOIN content_versions cv ON cv.id=ci.published_version_id\n             WHERE {' AND '.join(clauses)} GROUP BY p.id,cv.language,ci.updated_at\n             ORDER BY min(ps.starts_at),p.title LIMIT %s",
        params,
    )


PUBLIC_PROGRAM_LIMIT = 200


def published_festival(connection, code: str) -> dict:
    return found(
        one(
            connection,
            "SELECT id,code,name,description,timezone,starts_at,ends_at,status,default_language,\n                  supported_languages,visitor_menus,transport,\n                  kiosk_camera_enabled,updated_at FROM festivals\n           WHERE code=%s AND status IN ('PUBLISHED','ONGOING','ENDED')",
            (code,),
        ),
        "게시된 축제를 찾을 수 없습니다.",
    )


def visitor_language(festival: dict, requested: str | None, request: Request) -> str:
    header = request.headers.get("Accept-Language", "").split(",", 1)[0].split(";", 1)[0].strip()
    return supported_language(
        requested or header or None, festival["supported_languages"], festival["default_language"]
    )


router = APIRouter(tags=["public"])


@router.get("/public/festivals/{festival_code}")
def festival_home(festival_code: str, request: Request, response: Response, connection: Db):
    result = published_festival(connection, festival_code)
    cache_public(response, 120)
    return success(request, result)


@router.get("/public/festivals/{festival_code}/programs")
def programs(
    festival_code: str,
    request: Request,
    response: Response,
    connection: Db,
    selected_date: Annotated[date | None, Query(alias="date")] = None,
    area_id: Annotated[str | None, Query(alias="areaId")] = None,
    category: str | None = None,
    status: str = "OPEN",
    language: str | None = None,
):
    festival = published_festival(connection, festival_code)
    language = visitor_language(festival, language, request)
    rows = query_public_programs(
        connection,
        festival["id"],
        language,
        festival["default_language"],
        PUBLIC_PROGRAM_LIMIT + 1,
        category=category,
        area_id=area_id,
        status=status,
        selected_date=selected_date,
    )
    has_next = len(rows) > PUBLIC_PROGRAM_LIMIT
    rows = rows[:PUBLIC_PROGRAM_LIMIT]
    cache_public(response, 60)
    return success(
        request, rows, page={"nextCursor": None, "hasNext": has_next, "limit": PUBLIC_PROGRAM_LIMIT}
    )


@router.get("/public/festivals/{festival_code}/programs/{program_slug}")
def program_detail(
    festival_code: str,
    program_slug: str,
    request: Request,
    response: Response,
    connection: Db,
    language: str | None = None,
):
    festival = published_festival(connection, festival_code)
    language = visitor_language(festival, language, request)
    row = found(
        one(
            connection,
            "SELECT p.id,p.slug,p.title,p.summary,p.category,p.accessibility,p.updated_at,cv.language,cv.body,\n                  ci.updated_at AS published_at,\n                  coalesce(jsonb_agg(jsonb_build_object('id',ps.id,'startsAt',ps.starts_at,'endsAt',ps.ends_at,\n                    'capacity',ps.capacity,'status',ps.status,'area',jsonb_build_object('id',a.id,'name',a.name))\n                    ORDER BY ps.starts_at) FILTER(WHERE ps.id IS NOT NULL),'[]') AS sessions\n           FROM programs p JOIN content_items ci ON ci.festival_id=p.festival_id AND ci.resource_type='PROGRAM'\n             AND ci.resource_id=p.id AND ci.lifecycle_status='PUBLISHED'\n           JOIN content_versions cv ON cv.id=ci.published_version_id AND cv.language IN (%(language)s,%(default_language)s)\n           LEFT JOIN program_sessions ps ON ps.program_id=p.id LEFT JOIN festival_areas a ON a.id=ps.area_id\n           WHERE p.festival_id=%(festival_id)s AND p.slug=%(program_slug)s AND p.status='PUBLISHED'\n           GROUP BY p.id,cv.id,ci.updated_at ORDER BY (cv.language=%(language)s) DESC LIMIT 1",
            {
                "language": language,
                "default_language": festival["default_language"],
                "festival_id": festival["id"],
                "program_slug": program_slug,
            },
        ),
        "게시된 프로그램을 찾을 수 없습니다.",
    )
    cache_public(response, 60)
    return success(request, row)


@router.get("/public/festivals/{festival_code}/areas")
def areas(festival_code: str, request: Request, response: Response, connection: Db):
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        "SELECT id,name,area_type,latitude,longitude,status,updated_at FROM festival_areas WHERE festival_id=%s AND status='ACTIVE' ORDER BY name",
        (festival["id"],),
    )
    cache_public(response, 60)
    return success(request, rows)


@router.get("/public/festivals/{festival_code}/facilities")
def facilities(
    festival_code: str,
    request: Request,
    response: Response,
    connection: Db,
    type_: Annotated[str | None, Query(alias="type")] = None,
):
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        f"SELECT f.id,f.name,f.facility_type,f.accessibility,f.operating_hours,f.status,f.updated_at,\n        jsonb_build_object('id',a.id,'name',a.name,'latitude',a.latitude,'longitude',a.longitude) AS area\n        FROM facilities f JOIN festival_areas a ON a.id=f.area_id WHERE f.festival_id=%(festival_id)s AND f.status='ACTIVE'\n        AND (%(type)s::text IS NULL OR f.facility_type=%(type)s)\n        ORDER BY {safety_facility_order('f.facility_type')},f.name",
        {"festival_id": festival["id"], "type": type_},
    )
    cache_public(response, 60)
    return success(request, rows)


@router.get("/public/festivals/{festival_code}/crowd")
def crowd(festival_code: str, request: Request, response: Response, connection: Db):
    festival = published_festival(connection, festival_code)
    zones = all_rows(
        connection,
        "SELECT DISTINCT ON (cs.area_id) cs.area_id,a.name,cs.crowd_level,cs.people_count,\n        cs.estimated_wait_min,cs.captured_at,cs.expires_at,(cs.expires_at<=now()) AS stale\n        FROM crowd_snapshots cs JOIN festival_areas a ON a.id=cs.area_id\n        WHERE cs.festival_id=%s AND a.status='ACTIVE' ORDER BY cs.area_id,cs.captured_at DESC",
        (festival["id"],),
    )
    crowded = any(
        (zone["crowd_level"] in ("BUSY", "FULL") and (not zone["stale"]) for zone in zones)
    )
    alternatives = (
        all_rows(
            connection,
            "WITH latest AS (\n          SELECT DISTINCT ON (area_id) area_id,crowd_level,expires_at FROM crowd_snapshots\n          WHERE festival_id=%(festival_id)s ORDER BY area_id,captured_at DESC\n        )\n        SELECT DISTINCT ON (p.id) p.id,p.slug,p.title,ps.starts_at,ps.ends_at,a.id AS area_id,a.name AS area_name\n        FROM program_sessions ps JOIN programs p ON p.id=ps.program_id JOIN festival_areas a ON a.id=ps.area_id\n        JOIN content_items ci ON ci.festival_id=p.festival_id AND ci.resource_type='PROGRAM' AND ci.resource_id=p.id AND ci.lifecycle_status='PUBLISHED'\n        LEFT JOIN latest l ON l.area_id=ps.area_id\n        WHERE p.festival_id=%(festival_id)s AND p.status='PUBLISHED' AND ps.status='OPEN' AND ps.ends_at>now()\n          AND (l.area_id IS NULL OR l.crowd_level NOT IN ('BUSY','FULL') OR l.expires_at<=now())\n        ORDER BY p.id,ps.starts_at LIMIT 5",
            {"festival_id": festival["id"]},
        )
        if crowded
        else []
    )
    for zone in zones:
        zone["alternative_programs"] = (
            alternatives if zone["crowd_level"] in ("BUSY", "FULL") else []
        )
    cache_public(response, 15)
    return success(
        request,
        {
            "updatedAt": max((zone["captured_at"] for zone in zones), default=None),
            "stale": not any((not zone["stale"] for zone in zones)) if zones else True,
            "zones": zones,
            "sources": ["crowd_snapshots", "program_sessions"],
        },
    )


@router.get("/public/festivals/{festival_code}/map")
def festival_map(festival_code: str, request: Request, response: Response, connection: Db):
    festival = published_festival(connection, festival_code)
    areas_data = all_rows(
        connection,
        "SELECT id,name,area_type,latitude,longitude,status FROM festival_areas WHERE festival_id=%s AND status='ACTIVE'",
        (festival["id"],),
    )
    facilities_data = all_rows(
        connection,
        "SELECT id,area_id,name,facility_type,accessibility,operating_hours,status FROM facilities WHERE festival_id=%s AND status='ACTIVE'",
        (festival["id"],),
    )
    programs_data = all_rows(
        connection,
        "SELECT DISTINCT p.id,p.slug,p.title,ps.area_id FROM programs p JOIN program_sessions ps ON ps.program_id=p.id\n        JOIN content_items ci ON ci.resource_type='PROGRAM' AND ci.resource_id=p.id AND ci.lifecycle_status='PUBLISHED'\n        WHERE p.festival_id=%s AND p.status='PUBLISHED' AND ps.status NOT IN ('CANCELLED','ENDED')",
        (festival["id"],),
    )
    cache_public(response, 60)
    return success(
        request,
        {
            "festivalTimezone": festival["timezone"],
            "areas": areas_data,
            "facilities": facilities_data,
            "programs": programs_data,
        },
    )


@router.get("/public/festivals/{festival_code}/announcements")
def announcements(festival_code: str, request: Request, response: Response, connection: Db):
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        "SELECT a.id,a.title,a.severity,a.audience,a.target_area_ids,a.starts_at,a.ends_at,\n        CASE WHEN a.ends_at IS NOT NULL AND a.ends_at<=now() THEN 'EXPIRED' ELSE 'ACTIVE' END AS status,\n        cv.body,cv.language,a.updated_at FROM announcements a JOIN content_versions cv ON cv.id=a.content_version_id\n        WHERE a.festival_id=%s AND a.status IN ('ACTIVE','SCHEDULED') AND a.starts_at<=now()\n          AND (a.ends_at IS NULL OR a.ends_at>now()) AND a.audience ? 'VISITOR' AND cv.status='APPROVED'\n        ORDER BY CASE a.severity WHEN 'EMERGENCY' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END,a.starts_at DESC",
        (festival["id"],),
    )
    cache_public(response, 15)
    return success(request, rows)


@router.get("/public/festivals/{festival_code}/announcements/{announcement_id}")
def announcement(
    festival_code: str, announcement_id: str, request: Request, response: Response, connection: Db
):
    festival = published_festival(connection, festival_code)
    row = found(
        one(
            connection,
            "SELECT a.id,a.title,a.severity,a.audience,a.target_area_ids,a.starts_at,a.ends_at,cv.body,cv.language,a.updated_at\n        FROM announcements a JOIN content_versions cv ON cv.id=a.content_version_id WHERE a.id=%s AND a.festival_id=%s\n          AND a.status IN ('ACTIVE','SCHEDULED') AND a.starts_at<=now() AND (a.ends_at IS NULL OR a.ends_at>now())\n          AND a.audience ? 'VISITOR' AND cv.status='APPROVED'",
            (announcement_id, festival["id"]),
        ),
        "노출 중인 공지를 찾을 수 없습니다.",
    )
    cache_public(response, 15)
    return success(request, row)


@router.post("/public/festivals/{festival_code}/visitor-sessions", status_code=201)
def create_visitor_session(
    festival_code: str, body: VisitorSessionIn, request: Request, connection: Db, response: Response
):
    festival = published_festival(connection, festival_code)
    token = tokens.random_token("vs")
    expires_at = datetime.now(UTC) + timedelta(hours=settings.visitor_session_hours)
    language = visitor_language(festival, body.language, request)
    area_id = (
        body.area_id
        if body.area_id and active_area(connection, body.area_id, festival["id"])
        else None
    )
    row = one(
        connection,
        "INSERT INTO visitor_sessions(festival_id,anonymous_token_hash,language,accessibility_preferences,\n        consents,expires_at,current_area_id,area_source,area_assigned_at)\n        VALUES(%(festival_id)s,%(hash_token_token)s,%(language)s,%(jsonb_accessibility_preferences)s,%(jsonb_consents)s,%(expires_at)s,%(area_id)s,%(area_source)s,CASE WHEN %(area_id)s::uuid IS NULL THEN NULL ELSE now() END) RETURNING id",
        {
            "festival_id": festival["id"],
            "hash_token_token": tokens.hash_token(token),
            "language": language,
            "jsonb_accessibility_preferences": jsonb(body.accessibility_preferences),
            "jsonb_consents": jsonb(body.consents),
            "expires_at": expires_at,
            "area_id": area_id,
            "area_source": "QR" if area_id else None,
        },
    )
    identity = record_identity(connection, festival["id"], row["id"], request)
    return success(
        request,
        {
            "id": row["id"],
            "sessionToken": token,
            "expiresAt": expires_at,
            "language": language,
            "accessibilityPreferences": body.accessibility_preferences,
            "areaId": area_id,
            "identity": identity,
            "festival": {
                "code": festival["code"],
                "timezone": festival["timezone"],
                "supportedLanguages": festival["supported_languages"],
            },
        },
    )


@router.get("/public/festivals/{festival_code}/surveys")
def surveys(festival_code: str, request: Request, response: Response, connection: Db):
    festival = published_festival(connection, festival_code)
    rows = all_rows(
        connection,
        "SELECT s.id,s.title,s.description,s.starts_at,s.ends_at,\n        coalesce(jsonb_agg(jsonb_build_object('id',q.id,'prompt',q.prompt,'type',q.question_type,'options',q.options,\n          'required',q.required,'position',q.position) ORDER BY q.position) FILTER(WHERE q.id IS NOT NULL),'[]') AS questions\n        FROM surveys s LEFT JOIN survey_questions q ON q.survey_id=s.id WHERE s.festival_id=%s AND s.status='ACTIVE'\n          AND (s.starts_at IS NULL OR s.starts_at<=now()) AND (s.ends_at IS NULL OR s.ends_at>now())\n        GROUP BY s.id ORDER BY s.created_at",
        (festival["id"],),
    )
    cache_public(response, 30)
    return success(request, rows)
