import { purge_personal_data, purge_sessions } from "../../privacy/api.mjs";

export const MAX_ATTEMPTS = 3;
export const PURGE_EVERY_TICKS = 3600;

async function comparison(uow, report) {
  if (!report.compare_with_festival_id) return [];
  const other = await uow.jobs.listApprovedReportMetrics(
    report.compare_with_festival_id,
    report.period_from,
    report.period_to,
  );
  return other.map((row) => ({
    name: row.name,
    category: row.category,
    unit: row.unit,
    value: row.value,
  }));
}

async function generate_esg_report(uow, job) {
  const report = await uow.jobs.findReportById(job.resource_id);
  if (!report) throw new Error("report not found");
  const metrics = await uow.jobs.listApprovedReportMetrics(
    report.festival_id,
    report.period_from,
    report.period_to,
  );
  const comp = await comparison(uow, report);
  const baseline = Object.fromEntries(comp.map((row) => [row.name, row.value]));
  for (const metric of metrics) {
    if (Object.hasOwn(baseline, metric.name)) {
      metric.comparisonValue = baseline[metric.name];
      metric.comparisonDelta = Number(
        ((metric.value || 0) - (baseline[metric.name] || 0)).toFixed(4),
      );
    }
  }
  const snapshot = {
    generatedAt: new Date().toISOString(),
    metrics,
    comparison: comp.length
      ? { festivalId: String(report.compare_with_festival_id), metrics: comp }
      : null,
  };
  await uow.jobs.saveReportDraftSnapshot(job.resource_id, snapshot);
  return { reportId: String(job.resource_id) };
}

async function export_esg_report(uow, job) {
  const report = await uow.jobs.findReportById(job.resource_id);
  if (!report) throw new Error("report not found");
  if (report.status !== "APPROVED") {
    throw new Error("report is not in APPROVED status");
  }
  const exportFormat = job.result?.format || report.format;
  const artifact = uow.exports.build_report_artifact(report, exportFormat);
  await uow.jobs.markReportExported(job.resource_id);
  return {
    reportId: String(job.resource_id),
    format: exportFormat,
    artifacts: [artifact],
  };
}

export const JOB_HANDLERS = {
  GENERATE_ESG_REPORT: [generate_esg_report, true],
  EXPORT_ESG_REPORT: [export_esg_report, false],
};

export async function fail_job(
  uow,
  job,
  handler_known,
  revert_resource,
  error,
) {
  const attempts = job.attempts + 1;
  const retryable = handler_known && attempts < MAX_ATTEMPTS;
  await uow.jobs.markJobFailed(
    job.id,
    retryable ? "PENDING" : "FAILED",
    attempts,
    String(error?.message ?? error),
  );
  console.warn(
    `잡 실패 ${job.id} (${job.job_type}) 시도 ${attempts}/${MAX_ATTEMPTS}: ${error?.message ?? error}`,
  );
  if (!retryable && job.resource_type === "ESG_REPORT" && revert_resource) {
    await uow.jobs.markReportFailed(job.resource_id);
  }
}

export async function process_one_job(uow, handlers = JOB_HANDLERS) {
  const job = await uow.jobs.claimNextPendingJob(MAX_ATTEMPTS);
  if (!job) return false;
  await uow.jobs.markJobRunning(job.id);
  const [handler, revert_resource] = handlers[job.job_type] ?? [null, false];
  try {
    const result = await uow.savepoint(async () => {
      if (!handler) throw new Error(`unsupported job type: ${job.job_type}`);
      return await handler(uow, job);
    });
    await uow.jobs.markJobCompleted(job.id, result);
  } catch (error) {
    await fail_job(uow, job, handler !== null, revert_resource, error);
  }
  await uow.commit();
  return true;
}

export async function purge_expired(uow) {
  await uow.jobs.purgeExpiredRequestLimits(Math.floor(Date.now() / 60000) - 2);
  await uow.jobs.purgeExpiredIdempotencyRecords(
    uow.policy.idempotency_retention_days,
  );
  await uow.jobs.purgeExpiredRefreshTokens();
  const counts = await purge_personal_data(uow);
  const stale = await purge_sessions(
    uow,
    null,
    uow.policy.visitor_session_retention_days,
  );
  await uow.commit();
  return { counts, stale };
}
