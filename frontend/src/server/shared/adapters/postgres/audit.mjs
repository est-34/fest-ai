import { jsonb } from "../../../infrastructure/db.mjs";

export class PostgresAuditRepository {
  constructor(session) {
    this.session = session;
  }

  record({
    festival_id,
    actor_id,
    action,
    resource_type,
    resource_id,
    request_id,
    before_data,
    after_data,
  }) {
    return this.session.execute(
      `INSERT INTO audit_logs(festival_id,actor_id,action,resource_type,resource_id,before_data,after_data,request_id)
 VALUES(%s,%s,%s,%s,%s,%s,%s,%s)`,
      [
        festival_id,
        actor_id,
        action,
        resource_type,
        resource_id,
        jsonb(before_data),
        jsonb(after_data),
        request_id,
      ],
    );
  }
}
