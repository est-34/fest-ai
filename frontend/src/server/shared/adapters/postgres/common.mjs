import { one, set_clause } from "../../../infrastructure/db.mjs";

export class PostgresCommonRepository {
  constructor(session) {
    this.session = session;
  }

  findRow(table, id, festival_id) {
    const where = `id=%s AND ${table === "festivals" ? "id" : "festival_id"}=%s`;
    return one(this.session, `SELECT * FROM ${table} WHERE ${where}`, [
      id,
      festival_id,
    ]);
  }

  updateRow(table, id, festival_id, values, version, required_status = "") {
    const [clause, params] = set_clause(values);
    const where = `id=%s AND ${table === "festivals" ? "id" : "festival_id"}=%s`;
    params.push(id, festival_id, version);
    if (required_status) params.push(required_status);
    return one(
      this.session,
      `UPDATE ${table} SET ${clause},version=version+1,updated_at=now()
 WHERE ${where} AND version=%s${required_status ? " AND status=%s" : ""} RETURNING *`,
      params,
    );
  }

  inFestival(table, id, festival_id) {
    return one(
      this.session,
      `SELECT 1 FROM ${table} WHERE id=%s AND festival_id=%s`,
      [id, festival_id],
    );
  }

  activeArea(area_id, festival_id) {
    return one(
      this.session,
      "SELECT 1 FROM festival_areas WHERE id=%s AND festival_id=%s AND status='ACTIVE'",
      [area_id, festival_id],
    );
  }
}
