import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

const REPORT_METRICS_SQL = `SELECT m.id AS "metricId",m.name,m.category,v.id AS "metricVersionId",v.version_no AS "versionNo",
          v.formula,v.unit,v.target,sum(em.value)::float8 AS value,count(em.id)::int AS "measurementCount",
          coalesce(sum((SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)),0)::int AS "evidenceCount",
          max(em.measured_at) AS "lastMeasuredAt"
   FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id
   JOIN esg_metrics m ON m.id=v.metric_id
   WHERE em.festival_id=%s AND em.status='APPROVED' AND em.measured_at BETWEEN %s AND %s
   GROUP BY m.id,m.name,m.category,v.id,v.version_no,v.formula,v.unit,v.target ORDER BY m.category,m.name`;

export class PostgresJobsRepository {
  constructor(session) {
    this.session = session;
  }

  findJobForUser(job_id, organization_id, super_admin, scope) {
    return one(
      this.session,
      `SELECT j.* FROM jobs j JOIN festivals f ON f.id=j.festival_id
        WHERE j.id=%(job_id)s AND f.organization_id=%(organization_id)s
        AND (%(super_admin)s OR %(scope)s::jsonb ? j.festival_id::text OR %(scope)s::jsonb ? '*')`,
      { job_id, organization_id, super_admin, scope: jsonb(scope) },
    );
  }

  claimNextPendingJob(maxAttempts) {
    return one(
      this.session,
      `SELECT * FROM jobs WHERE status='PENDING' AND attempts<%s
                ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`,
      [maxAttempts],
    );
  }

  markJobRunning(job_id) {
    return this.session.execute(
      "UPDATE jobs SET status='RUNNING',updated_at=now() WHERE id=%s",
      [job_id],
    );
  }

  markJobCompleted(job_id, result) {
    return this.session.execute(
      "UPDATE jobs SET status='COMPLETED',result=%s,updated_at=now() WHERE id=%s",
      [jsonb(result), job_id],
    );
  }

  markJobFailed(job_id, status, attempts, error) {
    return this.session.execute(
      "UPDATE jobs SET status=%s,attempts=%s,error=%s,updated_at=now() WHERE id=%s",
      [status, attempts, error, job_id],
    );
  }

  findReportById(report_id) {
    return one(this.session, "SELECT * FROM esg_reports WHERE id=%s", [
      report_id,
    ]);
  }

  listApprovedReportMetrics(festival_id, period_from, period_to) {
    return all_rows(this.session, REPORT_METRICS_SQL, [
      festival_id,
      period_from,
      period_to,
    ]);
  }

  saveReportDraftSnapshot(report_id, snapshot) {
    return this.session.execute(
      "UPDATE esg_reports SET status='DRAFT',snapshot=%s,updated_at=now() WHERE id=%s",
      [jsonb(snapshot), report_id],
    );
  }

  markReportExported(report_id) {
    return this.session.execute(
      "UPDATE esg_reports SET status='EXPORTED',updated_at=now() WHERE id=%s",
      [report_id],
    );
  }

  markReportFailed(report_id) {
    return this.session.execute(
      "UPDATE esg_reports SET status='FAILED',updated_at=now() WHERE id=%s",
      [report_id],
    );
  }

  purgeExpiredRequestLimits(cutoffWindowId) {
    return this.session.execute(
      "DELETE FROM request_limits WHERE window_id<%s",
      [cutoffWindowId],
    );
  }

  purgeExpiredIdempotencyRecords(retentionDays) {
    return this.session.execute(
      "DELETE FROM idempotency_records WHERE created_at<now()-make_interval(days => %s)",
      [retentionDays],
    );
  }

  purgeExpiredRefreshTokens() {
    return this.session.execute(
      "DELETE FROM refresh_tokens WHERE expires_at<now()-interval '30 days' OR revoked_at<now()-interval '30 days'",
    );
  }
}
