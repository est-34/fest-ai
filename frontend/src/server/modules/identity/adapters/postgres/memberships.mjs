import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

export class PostgresMembershipsRepository {
  constructor(session) {
    this.session = session;
  }

  listByOrganization(organization_id) {
    return all_rows(
      this.session,
      `SELECT m.id,m.user_id,u.email,u.name,m.role,m.festival_scope,m.status,m.created_at
        FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=%s ORDER BY m.created_at`,
      [organization_id],
    );
  }

  findById(membership_id, organization_id) {
    return one(
      this.session,
      "SELECT * FROM memberships WHERE id=%s AND organization_id=%s",
      [membership_id, organization_id],
    );
  }

  insertUserIfNew(email, password_hash, name) {
    return one(
      this.session,
      `INSERT INTO users(email,password_hash,name) VALUES(%s,%s,%s)
        ON CONFLICT(email) DO NOTHING RETURNING id,email,name`,
      [email, password_hash, name],
    );
  }

  insertMembership(organization_id, user_id, role, festival_scope) {
    return one(
      this.session,
      "INSERT INTO memberships(organization_id,user_id,role,festival_scope) VALUES(%s,%s,%s,%s) RETURNING *",
      [organization_id, user_id, role, jsonb(festival_scope)],
    );
  }

  updateMembership(membership_id, organization_id, patch) {
    return one(
      this.session,
      `UPDATE memberships SET role=coalesce(%(role)s,role),
        festival_scope=coalesce(%(scope)s,festival_scope),status=coalesce(%(status)s,status),
        deactivated_at=CASE WHEN coalesce(%(status)s,status)='INACTIVE' THEN coalesce(deactivated_at,now()) END
        WHERE id=%(membership_id)s AND organization_id=%(organization_id)s RETURNING *`,
      {
        role: patch.role,
        scope:
          patch.festival_scope !== null ? jsonb(patch.festival_scope) : null,
        status: patch.status,
        membership_id,
        organization_id,
      },
    );
  }

  deactivateMembership(membership_id, organization_id) {
    return this.session.execute(
      "UPDATE memberships SET status='INACTIVE',deactivated_at=coalesce(deactivated_at,now()) WHERE id=%s AND organization_id=%s",
      [membership_id, organization_id],
    );
  }
}
