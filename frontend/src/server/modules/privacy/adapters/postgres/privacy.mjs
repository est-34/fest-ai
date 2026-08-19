import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

const SESSION_DATA_SUMMARY = `SELECT
    (SELECT count(*) FROM bookings WHERE visitor_session_id=%(session_id)s)::int AS bookings,
    (SELECT count(*) FROM coupon_issues WHERE visitor_session_id=%(session_id)s)::int AS coupon_issues,
    (SELECT count(*) FROM reward_events WHERE visitor_session_id=%(session_id)s)::int AS reward_events,
    (SELECT coalesce(sum(points_delta),0)::int FROM point_ledger WHERE visitor_session_id=%(session_id)s) AS points,
    (SELECT count(*) FROM course_plans WHERE visitor_session_id=%(session_id)s)::int AS course_plans,
    (SELECT count(*) FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id
       WHERE c.visitor_session_id=%(session_id)s)::int AS ai_messages`;

export class PostgresPrivacyRepository {
  constructor(session) {
    this.session = session;
  }

  findForeignKeyChildren(table) {
    return all_rows(
      this.session,
      `SELECT c.conrelid::regclass::text AS table_name,a.attname AS column_name
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
        WHERE c.contype='f' AND c.confrelid=%s::regclass AND c.conrelid<>c.confrelid`,
      [table],
    );
  }

  async tableHasIdColumn(table) {
    return Boolean(
      await one(
        this.session,
        `SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name=%s AND column_name='id'`,
        [table],
      ),
    );
  }

  async findChildIds(table, column, parentIds) {
    return (
      await all_rows(
        this.session,
        `SELECT id FROM ${table} WHERE ${column}=ANY(%s)`,
        [parentIds],
      )
    ).map((row) => row.id);
  }

  async deleteByColumn(table, column, parentIds) {
    return (
      await this.session.execute(
        `DELETE FROM ${table} WHERE ${column}=ANY(%s)`,
        [parentIds],
      )
    ).rowCount;
  }

  async deleteByIds(table, ids) {
    return (
      await this.session.execute(`DELETE FROM ${table} WHERE id=ANY(%s)`, [ids])
    ).rowCount;
  }

  async findAiConversationIdsByVisitor(visitor_id) {
    return (
      await all_rows(
        this.session,
        "SELECT id FROM ai_conversations WHERE visitor_session_id=%s",
        [visitor_id],
      )
    ).map((row) => row.id);
  }

  async findSessionIdsToPurge(visitor_id, expired_days) {
    let where;
    let params;
    if (visitor_id !== null) {
      [where, params] = ["id=%s", [visitor_id]];
    } else if (expired_days !== null) {
      [where, params] = [
        "expires_at<now()-make_interval(days => %s)",
        [expired_days],
      ];
    } else {
      [where, params] = [
        `EXISTS(SELECT 1 FROM festivals f
            WHERE f.id=visitor_sessions.festival_id AND f.ends_at<now()-interval '30 days')`,
        [],
      ];
    }
    return (
      await all_rows(
        this.session,
        `SELECT id FROM visitor_sessions WHERE ${where}`,
        params,
      )
    ).map((row) => row.id);
  }

  anonymizeSessionReference(table, sessionIds) {
    return this.session.execute(
      `UPDATE ${table} SET visitor_session_id=NULL WHERE visitor_session_id=ANY(%s)`,
      [sessionIds],
    );
  }

  async findExpiredAiConversationIds() {
    return (
      await all_rows(
        this.session,
        "SELECT id FROM ai_conversations WHERE created_at<now()-interval '90 days'",
      )
    ).map((row) => row.id);
  }

  async findExpiredSurveyResponseIds() {
    return (
      await all_rows(
        this.session,
        `SELECT id FROM survey_responses
                WHERE EXISTS(SELECT 1 FROM surveys s JOIN festivals f ON f.id=s.festival_id
                WHERE s.id=survey_responses.survey_id AND f.ends_at<now()-interval '365 days')`,
      )
    ).map((row) => row.id);
  }

  async deleteExpiredBusinessSales() {
    return (
      await this.session.execute(`DELETE FROM business_events be
        WHERE be.event_type='SALE' AND EXISTS(SELECT 1 FROM festival_businesses fb JOIN festivals f ON f.id=fb.festival_id
          WHERE fb.id=be.festival_business_id AND (NOT fb.sales_consent OR f.ends_at<now()-interval '365 days'))`)
    ).rowCount;
  }

  async deleteExpiredRecommendationEvents(retentionDays) {
    return (
      await this.session.execute(
        "DELETE FROM business_recommendation_events WHERE created_at<now()-make_interval(days => %s)",
        [retentionDays],
      )
    ).rowCount;
  }

  async purgeInactiveMerchantAccounts() {
    return (
      await this.session.execute(`UPDATE users u
        SET email='purged-'||u.id||'@invalid',name='(파기된 계정)',password_hash='',status='PURGED'
        WHERE u.status<>'PURGED' AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id
          AND m.role='MERCHANT' AND m.status='INACTIVE' AND m.deactivated_at<now()-interval '365 days')
          AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.status='ACTIVE')`)
    ).rowCount;
  }

  async countPriorIdentityEvents(festival_id, device_key) {
    return (
      await one(
        this.session,
        `SELECT count(*)::int AS count FROM visitor_identity_events
        WHERE festival_id=%s AND device_key=%s`,
        [festival_id, device_key],
      )
    ).count;
  }

  insertIdentityEvent(festival_id, session_id, device_key, event_type, prior) {
    return this.session.execute(
      `INSERT INTO visitor_identity_events(festival_id,visitor_session_id,device_key,event_type,prior_session_count)
        VALUES(%s,%s,%s,%s,%s)`,
      [festival_id, session_id, device_key, event_type, prior],
    );
  }

  findSessionConsents(visitor_id) {
    return one(
      this.session,
      "SELECT consents FROM visitor_sessions WHERE id=%s",
      [visitor_id],
    );
  }

  mergeSessionConsents(visitor_id, consents) {
    return one(
      this.session,
      "UPDATE visitor_sessions SET consents=consents||%s WHERE id=%s RETURNING consents",
      [jsonb(consents), visitor_id],
    );
  }

  listVisitorPrivacyRequests(visitor_id) {
    return all_rows(
      this.session,
      `SELECT id,request_type,status,detail,result,created_at,handled_at
        FROM privacy_requests WHERE visitor_session_id=%s ORDER BY created_at DESC`,
      [visitor_id],
    );
  }

  async hasActivePrivacyRequest(visitor_id, request_type) {
    return Boolean(
      await one(
        this.session,
        `SELECT 1 FROM privacy_requests WHERE visitor_session_id=%s AND request_type=%s
        AND status IN ('RECEIVED','IN_PROGRESS')`,
        [visitor_id, request_type],
      ),
    );
  }

  insertPrivacyRequest(festival_id, visitor_id, request_type, detail) {
    return one(
      this.session,
      `INSERT INTO privacy_requests(festival_id,visitor_session_id,request_type,detail)
        VALUES(%s,%s,%s,%s) RETURNING id,request_type,status,detail,created_at`,
      [festival_id, visitor_id, request_type, detail],
    );
  }

  findLastPurgeAudit() {
    return one(
      this.session,
      `SELECT created_at,after_data FROM audit_logs
        WHERE action='PURGE' AND resource_type='PERSONAL_DATA' ORDER BY created_at DESC LIMIT 1`,
      [],
    );
  }

  listFestivalPrivacyRequests(festival_id, status) {
    return all_rows(
      this.session,
      `SELECT pr.*,u.name AS handler_name FROM privacy_requests pr
        LEFT JOIN users u ON u.id=pr.handled_by WHERE pr.festival_id=%(festival_id)s
        AND (%(status)s::text IS NULL OR pr.status=%(status)s) ORDER BY pr.created_at DESC LIMIT 200`,
      { festival_id, status },
    );
  }

  lockPrivacyRequest(privacy_request_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM privacy_requests WHERE id=%s AND festival_id=%s FOR UPDATE",
      [privacy_request_id, festival_id],
    );
  }

  summarizeSessionData(session_id) {
    return one(this.session, SESSION_DATA_SUMMARY, { session_id });
  }

  detachPrivacyRequestSession(privacy_request_id) {
    return this.session.execute(
      "UPDATE privacy_requests SET visitor_session_id=NULL WHERE id=%s",
      [privacy_request_id],
    );
  }

  updatePrivacyRequest(privacy_request_id, status, note, result, handled_by) {
    return one(
      this.session,
      `UPDATE privacy_requests SET status=%s,detail=coalesce(%s,detail),result=%s,
        handled_by=%s,handled_at=now(),updated_at=now() WHERE id=%s RETURNING *`,
      [
        status,
        note,
        result ? jsonb(result) : null,
        handled_by,
        privacy_request_id,
      ],
    );
  }

  findVisitorIdentitySuspects(festival_id) {
    return all_rows(
      this.session,
      `WITH buckets AS (
          SELECT device_key,array_agg(visitor_session_id) AS session_ids,count(*)::int AS session_count,
                 min(created_at) AS first_at,max(created_at) AS last_at
          FROM visitor_identity_events WHERE festival_id=%s GROUP BY device_key HAVING count(*)>1
        )
        SELECT left(b.device_key,8) AS device_key,b.session_count,b.first_at,b.last_at,
          (SELECT count(*) FROM coupon_issues ci WHERE ci.visitor_session_id=ANY(b.session_ids))::int AS coupon_issues,
          (SELECT count(*) FROM reward_events re WHERE re.visitor_session_id=ANY(b.session_ids))::int AS reward_events,
          (SELECT count(*) FROM bookings bk WHERE bk.visitor_session_id=ANY(b.session_ids))::int AS bookings
        FROM buckets b ORDER BY b.session_count DESC,b.last_at DESC LIMIT 100`,
      [festival_id],
    );
  }

  findVisitorIdentityTotals(festival_id) {
    return one(
      this.session,
      `SELECT count(*)::int AS issuances,
        count(*) FILTER(WHERE event_type='REISSUED')::int AS reissues,
        count(DISTINCT device_key)::int AS devices FROM visitor_identity_events WHERE festival_id=%s`,
      [festival_id],
    );
  }
}
