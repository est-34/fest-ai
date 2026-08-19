import {
  all_rows,
  jsonb,
  keyset,
  one,
} from "../../../../infrastructure/db.mjs";

export class PostgresAdminEsgRepository {
  constructor(session) {
    this.session = session;
  }

  listDashboardMetrics(festival_id, category) {
    return all_rows(
      this.session,
      `WITH latest AS (
        SELECT DISTINCT ON (metric_id) * FROM esg_metric_versions ORDER BY metric_id,version_no DESC
      ) SELECT m.id,m.name,m.category,v.id AS metric_version_id,v.version_no,v.formula,v.unit,v.target,
        coalesce(sum(em.value) FILTER(WHERE em.status='APPROVED'),0) AS approved_value,
        count(em.*) FILTER(WHERE em.status IN('DRAFT','IN_REVIEW','REJECTED'))::int AS unapproved_count,
        count(em.*) FILTER(WHERE em.status='APPROVED')::int AS approved_count,
        CASE WHEN v.target IS NULL OR v.target=0 THEN NULL
          ELSE round(coalesce(sum(em.value) FILTER(WHERE em.status='APPROVED'),0)/v.target*100,2) END AS achievement_rate,
        max(em.measured_at) FILTER(WHERE em.status='APPROVED') AS latest_measurement_at
      FROM esg_metrics m LEFT JOIN latest v ON v.metric_id=m.id
      LEFT JOIN esg_metric_versions mv ON mv.metric_id=m.id
      LEFT JOIN esg_measurements em ON em.metric_version_id=mv.id
      WHERE m.festival_id=%(festival_id)s AND m.status='ACTIVE' AND (%(category)s::text IS NULL OR m.category=%(category)s)
      GROUP BY m.id,v.id,v.version_no,v.formula,v.unit,v.target ORDER BY m.category,m.name`,
      { festival_id, category },
    );
  }

  listMetrics(festival_id) {
    return all_rows(
      this.session,
      `SELECT m.*,coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version_no DESC)
        FILTER(WHERE v.id IS NOT NULL),'[]') versions FROM esg_metrics m LEFT JOIN esg_metric_versions v ON v.metric_id=m.id
        WHERE m.festival_id=%s GROUP BY m.id ORDER BY m.created_at`,
      [festival_id],
    );
  }

  insertMetric(festival_id, body, created_by) {
    return one(
      this.session,
      "INSERT INTO esg_metrics(festival_id,name,category,created_by) VALUES(%s,%s,%s,%s) RETURNING *",
      [festival_id, body.name, body.category, created_by],
    );
  }

  findMetric(metric_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM esg_metrics WHERE id=%s AND festival_id=%s",
      [metric_id, festival_id],
    );
  }

  listMetricVersions(metric_id) {
    return all_rows(
      this.session,
      "SELECT * FROM esg_metric_versions WHERE metric_id=%s ORDER BY version_no DESC",
      [metric_id],
    );
  }

  insertMetricVersion(metric_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO esg_metric_versions(metric_id,version_no,formula,unit,target,source_requirements,evidence_required,created_by)
        SELECT %(metric_id)s,coalesce(max(version_no),0)+1,%(formula)s,%(unit)s,%(target)s,%(jsonb_source_requirements)s,%(evidence_required)s,%(created_by)s FROM esg_metric_versions WHERE metric_id=%(metric_id)s RETURNING *`,
      {
        metric_id,
        formula: body.formula,
        unit: body.unit,
        target: body.target,
        jsonb_source_requirements: jsonb(body.source_requirements),
        evidence_required: body.evidence_required,
        created_by,
      },
    );
  }

  listMeasurements(params) {
    return all_rows(
      this.session,
      `SELECT em.*,m.name AS metric_name,m.category,v.version_no,v.unit,
        (SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)::int AS evidence_count
        FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id JOIN esg_metrics m ON m.id=v.metric_id
        WHERE em.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR em.status=%(status)s)
        AND ${keyset("measured_at", "em")}
        ORDER BY em.measured_at DESC,em.id DESC LIMIT %(limit)s`,
      params,
    );
  }

  async isMetricVersionInFestival(metric_version_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        `SELECT 1 FROM esg_metric_versions v JOIN esg_metrics m ON m.id=v.metric_id
            WHERE v.id=%s AND m.festival_id=%s`,
        [metric_version_id, festival_id],
      ),
    );
  }

  insertMeasurement(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO esg_measurements(festival_id,metric_version_id,value,source_type,source_ref,dedupe_key,
                measured_at,supersedes_id,created_by) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.metric_version_id,
        body.value,
        body.source_type,
        body.source_ref,
        body.dedupe_key,
        body.measured_at,
        body.supersedes_id,
        created_by,
      ],
    );
  }

  findMeasurementDetail(measurement_id, festival_id) {
    return one(
      this.session,
      `SELECT em.*,to_jsonb(v) metric_version FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id
        WHERE em.id=%s AND em.festival_id=%s`,
      [measurement_id, festival_id],
    );
  }

  listMeasurementEvidence(measurement_id) {
    return all_rows(
      this.session,
      "SELECT * FROM esg_evidence WHERE measurement_id=%s ORDER BY created_at",
      [measurement_id],
    );
  }

  listMeasurementReviews(measurement_id) {
    return all_rows(
      this.session,
      "SELECT * FROM esg_reviews WHERE measurement_id=%s ORDER BY created_at",
      [measurement_id],
    );
  }

  findMeasurement(measurement_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM esg_measurements WHERE id=%s AND festival_id=%s",
      [measurement_id, festival_id],
    );
  }

  updateDraftMeasurement(measurement_id, festival_id, body) {
    return one(
      this.session,
      `UPDATE esg_measurements SET value=coalesce(%s,value),source_type=coalesce(%s,source_type),
        source_ref=coalesce(%s,source_ref),measured_at=coalesce(%s,measured_at),updated_at=now()
        WHERE id=%s AND festival_id=%s AND status IN('DRAFT','REJECTED') RETURNING *`,
      [
        body.value,
        body.source_type,
        body.source_ref,
        body.measured_at,
        measurement_id,
        festival_id,
      ],
    );
  }

  async isMeasurementMutable(measurement_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM esg_measurements WHERE id=%s AND festival_id=%s AND status NOT IN('APPROVED','SUPERSEDED')",
        [measurement_id, festival_id],
      ),
    );
  }

  insertEvidence(measurement_id, body) {
    return one(
      this.session,
      "INSERT INTO esg_evidence(measurement_id,file_id,file_hash,evidence_type,issued_at) VALUES(%s,%s,%s,%s,%s) RETURNING *",
      [
        measurement_id,
        body.file_id,
        body.file_hash,
        body.evidence_type,
        body.issued_at,
      ],
    );
  }

  findMeasurementForReview(measurement_id, festival_id) {
    return one(
      this.session,
      `SELECT em.*,v.formula,v.unit,v.source_requirements,v.evidence_required,
        (SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)::int evidence_count
        FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id WHERE em.id=%s AND em.festival_id=%s`,
      [measurement_id, festival_id],
    );
  }

  insertReview(measurement_id, reviewer_id, decision, comment) {
    return this.session.execute(
      "INSERT INTO esg_reviews(measurement_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)",
      [measurement_id, reviewer_id, decision, comment],
    );
  }

  updateMeasurementStatus(measurement_id, decision) {
    return one(
      this.session,
      "UPDATE esg_measurements SET status=%s,updated_at=now() WHERE id=%s RETURNING *",
      [decision, measurement_id],
    );
  }

  supersedeMeasurement(supersedes_id) {
    return this.session.execute(
      "UPDATE esg_measurements SET status='SUPERSEDED',updated_at=now() WHERE id=%s AND status='APPROVED'",
      [supersedes_id],
    );
  }

  listReports(festival_id) {
    return all_rows(
      this.session,
      "SELECT * FROM esg_reports WHERE festival_id=%s ORDER BY created_at DESC",
      [festival_id],
    );
  }

  insertReport(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO esg_reports(festival_id,title,period_from,period_to,compare_with_festival_id,format,created_by)
            VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.title,
        body.period.from_,
        body.period.to,
        body.compare_with_festival_id,
        body.format,
        created_by,
      ],
    );
  }

  enqueueReportGenerationJob(festival_id, report_id) {
    return one(
      this.session,
      "INSERT INTO jobs(festival_id,job_type,resource_type,resource_id) VALUES(%s,'GENERATE_ESG_REPORT','ESG_REPORT',%s) RETURNING *",
      [festival_id, report_id],
    );
  }

  findReport(report_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM esg_reports WHERE id=%s AND festival_id=%s",
      [report_id, festival_id],
    );
  }

  updateDraftReport(report_id, festival_id, edit_metadata) {
    return one(
      this.session,
      "UPDATE esg_reports SET edit_metadata=%s,updated_at=now() WHERE id=%s AND festival_id=%s AND status='DRAFT' RETURNING *",
      [jsonb(edit_metadata), report_id, festival_id],
    );
  }

  findReportAuthorAndStatus(report_id, festival_id) {
    return one(
      this.session,
      "SELECT created_by,status FROM esg_reports WHERE id=%s AND festival_id=%s",
      [report_id, festival_id],
    );
  }

  approveDraftReport(report_id, festival_id) {
    return one(
      this.session,
      "UPDATE esg_reports SET status='APPROVED',updated_at=now() WHERE id=%s AND festival_id=%s AND status='DRAFT' RETURNING *",
      [report_id, festival_id],
    );
  }

  async isReportApproved(report_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM esg_reports WHERE id=%s AND festival_id=%s AND status='APPROVED'",
        [report_id, festival_id],
      ),
    );
  }

  enqueueReportExportJob(festival_id, report_id, format) {
    return one(
      this.session,
      `INSERT INTO jobs(festival_id,job_type,resource_type,resource_id,status,result)
        VALUES(%s,'EXPORT_ESG_REPORT','ESG_REPORT',%s,'PENDING',%s) RETURNING *`,
      [festival_id, report_id, jsonb({ format })],
    );
  }
}
