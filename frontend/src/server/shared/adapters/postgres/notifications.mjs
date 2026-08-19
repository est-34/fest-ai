export class PostgresNotificationsRepository {
  constructor(session) {
    this.session = session;
  }

  recordDeliveries(festival_id, type, ids, session_id) {
    return this.session.execute(
      `INSERT INTO notification_deliveries(festival_id,resource_type,resource_id,visitor_session_id)
 SELECT %s,%s,unnest(%s::uuid[]),%s ON CONFLICT DO NOTHING`,
      [festival_id, type, ids, session_id],
    );
  }
}
