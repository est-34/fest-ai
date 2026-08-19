import {
  created,
  logged,
  scoped,
} from "../../../shared/application/common.mjs";
import { idempotent } from "../../../shared/application/idempotency.mjs";
import {
  cursor_params,
  paged,
} from "../../../shared/application/pagination.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  found,
  isUniqueViolation,
  unprocessable,
} from "../../../shared/domain/errors.mjs";
import { validate_measurement_review } from "../domain.mjs";

export async function esg_dashboard({ festival_id, category, uow }) {
  const rows = await uow.admin_esg.listDashboardMetrics(festival_id, category);
  const warnings = rows
    .filter((row) => row.approved_count === 0 || row.unapproved_count > 0)
    .map((row) => ({
      metricId: row.id,
      type: row.approved_count === 0 ? "MISSING_DATA" : "UNAPPROVED_DATA",
      count: row.unapproved_count,
    }));
  const context = rows.map(
    (row) =>
      `${row.name}(${row.category}) 승인값 ${row.approved_value}${row.unit || ""}, 달성률 ${row.achievement_rate}%, 미승인 ${row.unapproved_count}건`,
  );
  await uow.commit();
  const brief = context.length
    ? await uow.ai.briefing(uow.ai.ESG_INSTRUCTION, context)
    : null;
  return Result({
    metrics: rows,
    dataQualityWarnings: warnings,
    source: "APPROVED_MEASUREMENTS_ONLY",
    aiBrief: brief,
    externalAiUsed: brief !== null,
  });
}

export async function metrics({ festival_id, uow }) {
  return Result(await uow.admin_esg.listMetrics(festival_id));
}

export async function create_metric({ festival_id, body, context, user, uow }) {
  const row = await uow.admin_esg.insertMetric(festival_id, body, user.id);
  await created(uow, context, user, festival_id, "ESG_METRIC", row);
  return Result(row, { status: 201 });
}

export async function metric({ festival_id, metric_id, uow }) {
  const row = found(await uow.admin_esg.findMetric(metric_id, festival_id));
  row.versions = await uow.admin_esg.listMetricVersions(metric_id);
  return Result(row);
}

export async function create_metric_version({
  festival_id,
  metric_id,
  body,
  context,
  user,
  uow,
}) {
  await scoped(uow, "esg_metrics", metric_id, festival_id);
  const row = await uow.admin_esg.insertMetricVersion(metric_id, body, user.id);
  await created(uow, context, user, festival_id, "ESG_METRIC_VERSION", row);
  return Result(row, { status: 201 });
}

export async function measurements({
  festival_id,
  uow,
  status,
  limit,
  cursor,
}) {
  const results = await uow.admin_esg.listMeasurements({
    festival_id,
    status,
    ...cursor_params(cursor, limit),
  });
  const [rows, page] = paged(results, limit, "measured_at");
  return Result(rows, { page });
}

export async function create_measurement({
  festival_id,
  body,
  context,
  user,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `esg-measurement:${festival_id}`,
    body,
    async work() {
      if (
        !(await uow.admin_esg.isMetricVersionInFestival(
          body.metric_version_id,
          festival_id,
        ))
      ) {
        throw bad_request(
          "FESTIVAL_SCOPE_MISMATCH",
          "지표 버전이 같은 축제에 속하지 않습니다.",
        );
      }
      let row;
      try {
        row = await uow.admin_esg.insertMeasurement(festival_id, body, user.id);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw conflict(
          "DUPLICATE_MEASUREMENT",
          "같은 지표 버전과 중복 키의 실적이 이미 존재합니다.",
        );
      }
      await created(uow, context, user, festival_id, "ESG_MEASUREMENT", row);
      return [201, row];
    },
  });
}

export async function measurement({ festival_id, measurement_id, uow }) {
  const row = found(
    await uow.admin_esg.findMeasurementDetail(measurement_id, festival_id),
  );
  row.evidence = await uow.admin_esg.listMeasurementEvidence(measurement_id);
  row.reviews = await uow.admin_esg.listMeasurementReviews(measurement_id);
  return Result(row);
}

export async function patch_measurement({
  festival_id,
  measurement_id,
  body,
  context,
  user,
  uow,
}) {
  const before = await uow.admin_esg.findMeasurement(
    measurement_id,
    festival_id,
  );
  const row = await uow.admin_esg.updateDraftMeasurement(
    measurement_id,
    festival_id,
    body,
  );
  if (!row) {
    throw bad_request(
      "IMMUTABLE_APPROVED_MEASUREMENT",
      "승인 전 실적만 수정할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UPDATE",
    "ESG_MEASUREMENT",
    measurement_id,
    { before_data: before, after_data: row },
  );
  return Result(row);
}

export async function add_evidence({
  festival_id,
  measurement_id,
  body,
  context,
  user,
  uow,
}) {
  if (
    !(await uow.admin_esg.isMeasurementMutable(measurement_id, festival_id))
  ) {
    throw bad_request(
      "IMMUTABLE_APPROVED_MEASUREMENT",
      "승인 전 실적에만 증빙을 추가할 수 있습니다.",
    );
  }
  const row = await uow.admin_esg.insertEvidence(measurement_id, body);
  await created(uow, context, user, festival_id, "ESG_EVIDENCE", row);
  return Result(row, { status: 201 });
}

export async function review_measurement({
  festival_id,
  measurement_id,
  body,
  context,
  user,
  uow,
}) {
  const row = found(
    await uow.admin_esg.findMeasurementForReview(measurement_id, festival_id),
  );
  validate_measurement_review(row, row.evidence_count, body.decision);
  await uow.admin_esg.insertReview(
    measurement_id,
    user.id,
    body.decision,
    body.comment,
  );
  const updated = await uow.admin_esg.updateMeasurementStatus(
    measurement_id,
    body.decision,
  );
  if (body.decision === "APPROVED" && updated.supersedes_id) {
    await uow.admin_esg.supersedeMeasurement(updated.supersedes_id);
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    body.decision,
    "ESG_MEASUREMENT",
    measurement_id,
    { after_data: updated },
  );
  return Result(updated);
}

export async function reports({ festival_id, uow }) {
  return Result(await uow.admin_esg.listReports(festival_id));
}

export async function create_report({
  festival_id,
  body,
  context,
  user,
  uow,
  idempotency_key,
}) {
  if (Date.parse(body.period.from_) >= Date.parse(body.period.to)) {
    throw bad_request("VALIDATION_ERROR", "보고 기간을 확인해 주세요.");
  }
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `esg-report:${festival_id}`,
    body,
    async work() {
      const report = await uow.admin_esg.insertReport(
        festival_id,
        body,
        user.id,
      );
      const job = await uow.admin_esg.enqueueReportGenerationJob(
        festival_id,
        report.id,
      );
      await logged(
        uow,
        context,
        user,
        festival_id,
        "GENERATE",
        "ESG_REPORT",
        report.id,
        { after_data: { jobId: job.id } },
      );
      return [
        202,
        { reportId: report.id, jobId: job.id, status: "GENERATING" },
      ];
    },
  });
}

export async function report({ festival_id, report_id, uow }) {
  return Result(found(await uow.admin_esg.findReport(report_id, festival_id)));
}

export async function patch_report({
  festival_id,
  report_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_esg.updateDraftReport(
    report_id,
    festival_id,
    body.edit_metadata,
  );
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "초안 보고서만 편집할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UPDATE",
    "ESG_REPORT",
    report_id,
    { after_data: row },
  );
  return Result(row);
}

export async function approve_report({
  festival_id,
  report_id,
  context,
  user,
  uow,
}) {
  const existing = found(
    await uow.admin_esg.findReportAuthorAndStatus(report_id, festival_id),
  );
  if (existing.created_by === user.id) {
    throw unprocessable(
      "AUTHOR_CANNOT_FINAL_APPROVE",
      "작성자는 자신이 만든 보고서를 승인할 수 없습니다.",
    );
  }
  const row = await uow.admin_esg.approveDraftReport(report_id, festival_id);
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "초안 보고서만 승인할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "APPROVED",
    "ESG_REPORT",
    report_id,
    { after_data: row },
  );
  return Result(row);
}

export async function export_report({
  festival_id,
  report_id,
  body,
  context,
  user,
  uow,
}) {
  if (!(await uow.admin_esg.isReportApproved(report_id, festival_id))) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "승인된 보고서만 내보낼 수 있습니다.",
    );
  }
  const job = await uow.admin_esg.enqueueReportExportJob(
    festival_id,
    report_id,
    body.format,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "EXPORT",
    "ESG_REPORT",
    report_id,
    { after_data: { jobId: job.id, format: body.format } },
  );
  return Result({ jobId: job.id, status: job.status }, { status: 202 });
}

export async function get_job({ job_id, user, uow }) {
  return Result(
    found(
      await uow.jobs.findJobForUser(
        job_id,
        user.organization_id,
        user.role === "SUPER_ADMIN",
        user.festival_scope,
      ),
    ),
  );
}
