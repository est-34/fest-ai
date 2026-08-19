import {
  all_rows,
  jsonb,
  one,
  safety_facility_order,
} from "../../../../infrastructure/db.mjs";

const FESTIVAL_INSERT = `INSERT INTO festivals(organization_id,code,name,description,timezone,starts_at,ends_at,default_language,supported_languages)
    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`;

export class PostgresAdminCoreRepository {
  constructor(session) {
    this.session = session;
  }

  listFestivals(organization_id, super_admin, scope) {
    return all_rows(
      this.session,
      `SELECT id,code,name,description,timezone,starts_at,ends_at,status,default_language,
        supported_languages,version,updated_at FROM festivals WHERE organization_id=%(organization_id)s
        AND (%(super_admin)s OR %(scope)s::jsonb ? id::text OR %(scope)s::jsonb ? '*') ORDER BY starts_at DESC`,
      { organization_id, super_admin, scope: jsonb(scope) },
    );
  }

  insertFestival([
    organization_id,
    code,
    name,
    description,
    timezone,
    starts_at,
    ends_at,
    default_language,
    supported_languages,
  ]) {
    return one(this.session, FESTIVAL_INSERT, [
      organization_id,
      code,
      name,
      description,
      timezone,
      starts_at,
      ends_at,
      default_language,
      jsonb(supported_languages),
    ]);
  }

  findFestivalById(festival_id) {
    return one(this.session, "SELECT * FROM festivals WHERE id=%s", [
      festival_id,
    ]);
  }

  listAreas(festival_id) {
    return all_rows(
      this.session,
      "SELECT * FROM festival_areas WHERE festival_id=%s ORDER BY name",
      [festival_id],
    );
  }

  insertArea(festival_id, body) {
    return one(
      this.session,
      `INSERT INTO festival_areas(festival_id,name,area_type,description,latitude,longitude,status)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.name,
        body.area_type,
        body.description,
        body.latitude,
        body.longitude,
        body.status,
      ],
    );
  }

  findArea(area_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM festival_areas WHERE id=%s AND festival_id=%s",
      [area_id, festival_id],
    );
  }

  listFacilities(festival_id) {
    return all_rows(
      this.session,
      `SELECT * FROM facilities WHERE festival_id=%s ORDER BY ${safety_facility_order()},name`,
      [festival_id],
    );
  }

  insertFacility(festival_id, body) {
    return one(
      this.session,
      `INSERT INTO facilities(festival_id,area_id,name,facility_type,accessibility,operating_hours,status)
        SELECT %(festival_id)s,%(area_id)s,%(name)s,%(facility_type)s,%(jsonb_accessibility)s,%(jsonb_operating_hours)s,%(status)s WHERE EXISTS(SELECT 1 FROM festival_areas WHERE id=%(area_id)s AND festival_id=%(festival_id)s) RETURNING *`,
      {
        festival_id,
        area_id: body.area_id,
        name: body.name,
        facility_type: body.facility_type,
        jsonb_accessibility: jsonb(body.accessibility),
        jsonb_operating_hours: jsonb(body.operating_hours),
        status: body.status,
      },
    );
  }

  findFacility(facility_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM facilities WHERE id=%s AND festival_id=%s",
      [facility_id, festival_id],
    );
  }

  listPrograms(festival_id) {
    return all_rows(
      this.session,
      "SELECT * FROM programs WHERE festival_id=%s ORDER BY created_at DESC",
      [festival_id],
    );
  }

  insertProgram(festival_id, body) {
    return one(
      this.session,
      "INSERT INTO programs(festival_id,slug,title,summary,category,accessibility,status) VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
      [
        festival_id,
        body.slug,
        body.title,
        body.summary,
        body.category,
        jsonb(body.accessibility),
        body.status,
      ],
    );
  }

  findProgram(program_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM programs WHERE id=%s AND festival_id=%s",
      [program_id, festival_id],
    );
  }

  listSessions(festival_id, program_id) {
    return all_rows(
      this.session,
      "SELECT * FROM program_sessions WHERE festival_id=%s AND program_id=%s ORDER BY starts_at",
      [festival_id, program_id],
    );
  }

  insertSession(festival_id, program_id, body) {
    return one(
      this.session,
      `INSERT INTO program_sessions(festival_id,program_id,area_id,starts_at,ends_at,capacity,status)
        SELECT %(festival_id)s,%(program_id)s,%(area_id)s,%(starts_at)s,%(ends_at)s,%(capacity)s,%(status)s WHERE EXISTS(SELECT 1 FROM programs WHERE id=%(program_id)s AND festival_id=%(festival_id)s)
        AND EXISTS(SELECT 1 FROM festival_areas WHERE id=%(area_id)s AND festival_id=%(festival_id)s) RETURNING *`,
      {
        festival_id,
        program_id,
        area_id: body.area_id,
        starts_at: body.starts_at,
        ends_at: body.ends_at,
        capacity: body.capacity,
        status: body.status,
      },
    );
  }

  async cloneFestivalChildren(festival_id, target_festival_id, shift) {
    await this.session.execute(
      `INSERT INTO festival_areas(festival_id,name,area_type,description,latitude,longitude,status)
        SELECT %s,name,area_type,description,latitude,longitude,'ACTIVE' FROM festival_areas
        WHERE festival_id=%s AND status='ACTIVE'`,
      [target_festival_id, festival_id],
    );
    await this.session.execute(
      `INSERT INTO facilities(festival_id,area_id,name,facility_type,accessibility,operating_hours,status)
        SELECT %(target_festival_id)s,new_area.id,f.name,f.facility_type,f.accessibility,f.operating_hours,'ACTIVE'
        FROM facilities f JOIN festival_areas old_area ON old_area.id=f.area_id
        JOIN festival_areas new_area ON new_area.festival_id=%(target_festival_id)s AND new_area.name=old_area.name
        WHERE f.festival_id=%(festival_id)s AND f.status='ACTIVE'`,
      { target_festival_id, festival_id },
    );
    await this.session.execute(
      `INSERT INTO programs(festival_id,slug,title,summary,category,accessibility,status)
        SELECT %s,slug,title,summary,category,accessibility,'DRAFT' FROM programs
        WHERE festival_id=%s AND status<>'ARCHIVED'`,
      [target_festival_id, festival_id],
    );
    await this.session.execute(
      `INSERT INTO program_sessions(festival_id,program_id,area_id,starts_at,ends_at,capacity,status)
        SELECT %(target_festival_id)s,new_program.id,new_area.id,ps.starts_at+%(shift)s,ps.ends_at+%(shift)s,ps.capacity,'OPEN'
        FROM program_sessions ps JOIN programs old_program ON old_program.id=ps.program_id
        JOIN festival_areas old_area ON old_area.id=ps.area_id
        JOIN programs new_program ON new_program.festival_id=%(target_festival_id)s AND new_program.slug=old_program.slug
        JOIN festival_areas new_area ON new_area.festival_id=%(target_festival_id)s AND new_area.name=old_area.name
        WHERE ps.festival_id=%(festival_id)s AND ps.status<>'CANCELLED'`,
      { target_festival_id, shift, festival_id },
    );
    return one(
      this.session,
      `SELECT
        (SELECT count(*)::int FROM festival_areas WHERE festival_id=%(target_festival_id)s) AS areas,
        (SELECT count(*)::int FROM facilities WHERE festival_id=%(target_festival_id)s) AS facilities,
        (SELECT count(*)::int FROM programs WHERE festival_id=%(target_festival_id)s) AS programs,
        (SELECT count(*)::int FROM program_sessions WHERE festival_id=%(target_festival_id)s) AS sessions`,
      { target_festival_id },
    );
  }
}
