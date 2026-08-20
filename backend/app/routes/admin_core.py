from fastapi import APIRouter, Request, Response

from app.db import all_rows, jsonb, one, safety_facility_order
from app.deps import Db, IfMatch, Manager, Scope, User
from app.errors import bad_request, forbidden, found
from app.http import archive, created, logged, patch_row, success
from app.schemas import (
    AreaIn,
    AreaPatch,
    CloneFestivalIn,
    FacilityIn,
    FacilityPatch,
    FestivalIn,
    FestivalPatch,
    ProgramIn,
    ProgramPatch,
    ProgramSessionIn,
    ProgramSessionPatch,
)

FESTIVAL_INSERT = "INSERT INTO festivals(organization_id,code,name,description,timezone,starts_at,ends_at,default_language,supported_languages)\n    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *"


def insert_festival(connection, params=()):
    return one(connection, FESTIVAL_INSERT, params)


def festival_by_id(connection, params=()):
    return one(connection, "SELECT * FROM festivals WHERE id=%s", params)


router = APIRouter(tags=["admin-festivals"])


@router.get("/admin/festivals")
def list_festivals(request: Request, user: User, connection: Db, response: Response):
    rows = all_rows(
        connection,
        "SELECT id,code,name,description,timezone,starts_at,ends_at,status,default_language,\n        supported_languages,version,updated_at FROM festivals WHERE organization_id=%(organization_id)s\n        AND (%(super_admin)s OR %(scope)s::jsonb ? id::text OR %(scope)s::jsonb ? '*') ORDER BY starts_at DESC",
        {
            "organization_id": user["organization_id"],
            "super_admin": user["role"] == "SUPER_ADMIN",
            "scope": jsonb(user["festival_scope"]),
        },
    )
    return success(request, rows)


@router.post("/admin/festivals", status_code=201)
def create_festival(
    body: FestivalIn, request: Request, user: Manager, connection: Db, response: Response
):
    if user["role"] != "SUPER_ADMIN" and "*" not in user["festival_scope"]:
        raise forbidden("FESTIVAL_SCOPE_DENIED", "새 축제를 만들 권한이 없습니다.")
    row = insert_festival(
        connection,
        (
            user["organization_id"],
            body.code,
            body.name,
            body.description,
            body.timezone,
            body.starts_at,
            body.ends_at,
            body.default_language,
            jsonb(body.supported_languages),
        ),
    )
    created(connection, request, user, str(row["id"]), "FESTIVAL", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}")
def get_festival(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    return success(request, festival_by_id(connection, (festival_id,)))


@router.patch("/admin/festivals/{festival_id}")
def update_festival(
    festival_id: str,
    body: FestivalPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    return success(
        request,
        patch_row(connection, request, user, "festivals", festival_id, festival_id, body, if_match),
    )


@router.get("/admin/festivals/{festival_id}/areas")
def list_areas(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    return success(
        request,
        all_rows(
            connection,
            "SELECT * FROM festival_areas WHERE festival_id=%s ORDER BY name",
            (festival_id,),
        ),
    )


@router.post("/admin/festivals/{festival_id}/areas", status_code=201)
def create_area(
    festival_id: str,
    body: AreaIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "INSERT INTO festival_areas(festival_id,name,area_type,description,latitude,longitude,status)\n        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
        (
            festival_id,
            body.name,
            body.area_type,
            body.description,
            body.latitude,
            body.longitude,
            body.status,
        ),
    )
    created(connection, request, user, festival_id, "FESTIVAL_AREAS", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/areas/{area_id}")
def get_area(
    festival_id: str, area_id: str, request: Request, _: Scope, connection: Db, response: Response
):
    return success(
        request,
        found(
            one(
                connection,
                "SELECT * FROM festival_areas WHERE id=%s AND festival_id=%s",
                (area_id, festival_id),
            )
        ),
    )


@router.patch("/admin/festivals/{festival_id}/areas/{area_id}")
def update_area(
    festival_id: str,
    area_id: str,
    body: AreaPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    return success(
        request,
        patch_row(
            connection, request, user, "festival_areas", area_id, festival_id, body, if_match
        ),
    )


@router.delete("/admin/festivals/{festival_id}/areas/{area_id}", status_code=204)
def archive_area(
    festival_id: str,
    area_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
) -> Response:
    return archive(connection, request, user, "festival_areas", area_id, festival_id, if_match)


@router.get("/admin/festivals/{festival_id}/facilities")
def list_facilities(
    festival_id: str, request: Request, _: Scope, connection: Db, response: Response
):
    return success(
        request,
        all_rows(
            connection,
            f"SELECT * FROM facilities WHERE festival_id=%s ORDER BY {safety_facility_order()},name",
            (festival_id,),
        ),
    )


@router.post("/admin/festivals/{festival_id}/facilities", status_code=201)
def create_facility(
    festival_id: str,
    body: FacilityIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "INSERT INTO facilities(festival_id,area_id,name,facility_type,accessibility,operating_hours,status)\n        SELECT %(festival_id)s,%(area_id)s,%(name)s,%(facility_type)s,%(jsonb_accessibility)s,%(jsonb_operating_hours)s,%(status)s WHERE EXISTS(SELECT 1 FROM festival_areas WHERE id=%(area_id)s AND festival_id=%(festival_id)s) RETURNING *",
        {
            "festival_id": festival_id,
            "area_id": body.area_id,
            "name": body.name,
            "facility_type": body.facility_type,
            "jsonb_accessibility": jsonb(body.accessibility),
            "jsonb_operating_hours": jsonb(body.operating_hours),
            "status": body.status,
        },
    )
    if not row:
        raise bad_request("AREA_SCOPE_MISMATCH", "구역이 같은 축제에 속하지 않습니다.")
    created(connection, request, user, festival_id, "FACILITIES", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/facilities/{facility_id}")
def get_facility(
    festival_id: str,
    facility_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
):
    return success(
        request,
        found(
            one(
                connection,
                "SELECT * FROM facilities WHERE id=%s AND festival_id=%s",
                (facility_id, festival_id),
            )
        ),
    )


@router.patch("/admin/festivals/{festival_id}/facilities/{facility_id}")
def update_facility(
    festival_id: str,
    facility_id: str,
    body: FacilityPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    return success(
        request,
        patch_row(
            connection, request, user, "facilities", facility_id, festival_id, body, if_match
        ),
    )


@router.delete("/admin/festivals/{festival_id}/facilities/{facility_id}", status_code=204)
def archive_facility(
    festival_id: str,
    facility_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
) -> Response:
    return archive(connection, request, user, "facilities", facility_id, festival_id, if_match)


@router.get("/admin/festivals/{festival_id}/programs")
def list_programs(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    return success(
        request,
        all_rows(
            connection,
            "SELECT * FROM programs WHERE festival_id=%s ORDER BY created_at DESC",
            (festival_id,),
        ),
    )


@router.post("/admin/festivals/{festival_id}/programs", status_code=201)
def create_program(
    festival_id: str,
    body: ProgramIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "INSERT INTO programs(festival_id,slug,title,summary,category,accessibility,status) VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
        (
            festival_id,
            body.slug,
            body.title,
            body.summary,
            body.category,
            jsonb(body.accessibility),
            body.status,
        ),
    )
    created(connection, request, user, festival_id, "PROGRAMS", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/programs/{program_id}")
def get_program(
    festival_id: str,
    program_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
):
    return success(
        request,
        found(
            one(
                connection,
                "SELECT * FROM programs WHERE id=%s AND festival_id=%s",
                (program_id, festival_id),
            )
        ),
    )


@router.patch("/admin/festivals/{festival_id}/programs/{program_id}")
def update_program(
    festival_id: str,
    program_id: str,
    body: ProgramPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    return success(
        request,
        patch_row(connection, request, user, "programs", program_id, festival_id, body, if_match),
    )


@router.delete("/admin/festivals/{festival_id}/programs/{program_id}", status_code=204)
def archive_program(
    festival_id: str,
    program_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
) -> Response:
    return archive(connection, request, user, "programs", program_id, festival_id, if_match)


@router.get("/admin/festivals/{festival_id}/programs/{program_id}/sessions")
def list_sessions(
    festival_id: str,
    program_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
):
    return success(
        request,
        all_rows(
            connection,
            "SELECT * FROM program_sessions WHERE festival_id=%s AND program_id=%s ORDER BY starts_at",
            (festival_id, program_id),
        ),
    )


@router.post("/admin/festivals/{festival_id}/programs/{program_id}/sessions", status_code=201)
def create_session(
    festival_id: str,
    program_id: str,
    body: ProgramSessionIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "INSERT INTO program_sessions(festival_id,program_id,area_id,starts_at,ends_at,capacity,status)\n        SELECT %(festival_id)s,%(program_id)s,%(area_id)s,%(starts_at)s,%(ends_at)s,%(capacity)s,%(status)s WHERE EXISTS(SELECT 1 FROM programs WHERE id=%(program_id)s AND festival_id=%(festival_id)s)\n        AND EXISTS(SELECT 1 FROM festival_areas WHERE id=%(area_id)s AND festival_id=%(festival_id)s) RETURNING *",
        {
            "festival_id": festival_id,
            "program_id": program_id,
            "area_id": body.area_id,
            "starts_at": body.starts_at,
            "ends_at": body.ends_at,
            "capacity": body.capacity,
            "status": body.status,
        },
    )
    if not row:
        raise bad_request("FESTIVAL_SCOPE_MISMATCH", "프로그램과 구역의 축제 범위를 확인해 주세요.")
    created(connection, request, user, festival_id, "PROGRAM_SESSIONS", row)
    return success(request, row)


@router.patch("/admin/festivals/{festival_id}/program-sessions/{session_id}")
def update_session(
    festival_id: str,
    session_id: str,
    body: ProgramSessionPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
):
    return success(
        request,
        patch_row(
            connection, request, user, "program_sessions", session_id, festival_id, body, if_match
        ),
    )


@router.delete("/admin/festivals/{festival_id}/program-sessions/{session_id}", status_code=204)
def cancel_session(
    festival_id: str,
    session_id: str,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
    if_match: IfMatch = None,
) -> Response:
    return archive(
        connection,
        request,
        user,
        "program_sessions",
        session_id,
        festival_id,
        if_match,
        status="CANCELLED",
    )


@router.post("/admin/festivals/{festival_id}/clone", status_code=201)
def clone_festival(
    festival_id: str,
    body: CloneFestivalIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    if user["role"] != "SUPER_ADMIN" and "*" not in user["festival_scope"]:
        raise forbidden("FESTIVAL_SCOPE_DENIED", "복제 축제를 만들 권한이 없습니다.")
    source = festival_by_id(connection, (festival_id,))
    row = insert_festival(
        connection,
        (
            user["organization_id"],
            body.code,
            body.name,
            source["description"],
            source["timezone"],
            body.starts_at,
            body.ends_at,
            source["default_language"],
            jsonb(source["supported_languages"]),
        ),
    )
    shift = body.starts_at - source["starts_at"]
    connection.execute(
        "INSERT INTO festival_areas(festival_id,name,area_type,description,latitude,longitude,status)\n        SELECT %s,name,area_type,description,latitude,longitude,'ACTIVE' FROM festival_areas\n        WHERE festival_id=%s AND status='ACTIVE'",
        (row["id"], festival_id),
    )
    connection.execute(
        "INSERT INTO facilities(festival_id,area_id,name,facility_type,accessibility,operating_hours,status)\n        SELECT %(target_festival_id)s,new_area.id,f.name,f.facility_type,f.accessibility,f.operating_hours,'ACTIVE'\n        FROM facilities f JOIN festival_areas old_area ON old_area.id=f.area_id\n        JOIN festival_areas new_area ON new_area.festival_id=%(target_festival_id)s AND new_area.name=old_area.name\n        WHERE f.festival_id=%(festival_id)s AND f.status='ACTIVE'",
        {"target_festival_id": row["id"], "festival_id": festival_id},
    )
    connection.execute(
        "INSERT INTO programs(festival_id,slug,title,summary,category,accessibility,status)\n        SELECT %s,slug,title,summary,category,accessibility,'DRAFT' FROM programs\n        WHERE festival_id=%s AND status<>'ARCHIVED'",
        (row["id"], festival_id),
    )
    connection.execute(
        "INSERT INTO program_sessions(festival_id,program_id,area_id,starts_at,ends_at,capacity,status)\n        SELECT %(target_festival_id)s,new_program.id,new_area.id,ps.starts_at+%(shift)s,ps.ends_at+%(shift)s,ps.capacity,'OPEN'\n        FROM program_sessions ps JOIN programs old_program ON old_program.id=ps.program_id\n        JOIN festival_areas old_area ON old_area.id=ps.area_id\n        JOIN programs new_program ON new_program.festival_id=%(target_festival_id)s AND new_program.slug=old_program.slug\n        JOIN festival_areas new_area ON new_area.festival_id=%(target_festival_id)s AND new_area.name=old_area.name\n        WHERE ps.festival_id=%(festival_id)s AND ps.status<>'CANCELLED'",
        {"target_festival_id": row["id"], "shift": shift, "festival_id": festival_id},
    )
    copied = one(
        connection,
        "SELECT\n        (SELECT count(*)::int FROM festival_areas WHERE festival_id=%(target_festival_id)s) AS areas,\n        (SELECT count(*)::int FROM facilities WHERE festival_id=%(target_festival_id)s) AS facilities,\n        (SELECT count(*)::int FROM programs WHERE festival_id=%(target_festival_id)s) AS programs,\n        (SELECT count(*)::int FROM program_sessions WHERE festival_id=%(target_festival_id)s) AS sessions",
        {"target_festival_id": row["id"]},
    )
    logged(
        connection,
        request,
        user,
        str(row["id"]),
        "CLONE",
        "FESTIVAL",
        str(row["id"]),
        after_data={"sourceFestivalId": festival_id, "copied": copied},
    )
    return success(request, {**row, "copied": copied})
