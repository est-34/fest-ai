import logging
import threading
from datetime import UTC, datetime

from app import esg_export, privacy
from app.config import settings
from app.coordination import prune
from app.db import all_rows, jsonb, one, pool

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 3
PURGE_EVERY_TICKS = 3600

REPORT_METRICS_SQL = """SELECT m.id AS "metricId",m.name,m.category,v.id AS "metricVersionId",v.version_no AS "versionNo",
          v.formula,v.unit,v.target,sum(em.value)::float8 AS value,count(em.id)::int AS "measurementCount",
          coalesce(sum((SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)),0)::int AS "evidenceCount",
          max(em.measured_at) AS "lastMeasuredAt"
   FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id
   JOIN esg_metrics m ON m.id=v.metric_id
   WHERE em.festival_id=%s AND em.status='APPROVED' AND em.measured_at BETWEEN %s AND %s
   GROUP BY m.id,m.name,m.category,v.id,v.version_no,v.formula,v.unit,v.target ORDER BY m.category,m.name"""


def _comparison(connection, report: dict) -> list[dict]:
    if not report.get("compare_with_festival_id"):
        return []
    other = all_rows(
        connection,
        REPORT_METRICS_SQL,
        (report["compare_with_festival_id"], report["period_from"], report["period_to"]),
    )
    return [
        {"name": row["name"], "category": row["category"], "unit": row["unit"], "value": row["value"]}
        for row in other
    ]


def _generate_esg_report(connection, job: dict) -> dict:
    report = one(connection, "SELECT * FROM esg_reports WHERE id=%s", (job["resource_id"],))
    if not report:
        raise ValueError("report not found")
    metrics = all_rows(
        connection,
        REPORT_METRICS_SQL,
        (report["festival_id"], report["period_from"], report["period_to"]),
    )
    comparison = _comparison(connection, report)
    baseline = {row["name"]: row["value"] for row in comparison}
    for metric in metrics:
        if metric["name"] in baseline:
            metric["comparisonValue"] = baseline[metric["name"]]
            metric["comparisonDelta"] = round(
                (metric["value"] or 0) - (baseline[metric["name"]] or 0), 4
            )
    snapshot = {
        "generatedAt": datetime.now(UTC).isoformat(),
        "metrics": metrics,
        "comparison": (
            {"festivalId": str(report["compare_with_festival_id"]), "metrics": comparison}
            if comparison
            else None
        ),
    }
    connection.execute(
        "UPDATE esg_reports SET status='DRAFT',snapshot=%s,updated_at=now() WHERE id=%s",
        (jsonb(snapshot), job["resource_id"]),
    )
    return {"reportId": str(job["resource_id"])}


def _export_esg_report(connection, job: dict) -> dict:
    report = one(connection, "SELECT * FROM esg_reports WHERE id=%s", (job["resource_id"],))
    if not report:
        raise ValueError("report not found")
    if report["status"] != "APPROVED":
        raise ValueError("report is not in APPROVED status")
    export_format = (job.get("result") or {}).get("format") or report["format"]
    artifact = esg_export.build_report_artifact(report, export_format)
    connection.execute(
        "UPDATE esg_reports SET status='EXPORTED',updated_at=now() WHERE id=%s",
        (job["resource_id"],),
    )
    return {"reportId": str(job["resource_id"]), "format": export_format, "artifacts": [artifact]}


JOB_HANDLERS = {
    "GENERATE_ESG_REPORT": (_generate_esg_report, True),
    "EXPORT_ESG_REPORT": (_export_esg_report, False),
}


def fail_job(
    connection, job: dict, handler_known: bool, revert_resource: bool, error: Exception
) -> None:
    attempts = job["attempts"] + 1
    retryable = handler_known and attempts < MAX_ATTEMPTS
    connection.execute(
        "UPDATE jobs SET status=%s,attempts=%s,error=%s,updated_at=now() WHERE id=%s",
        ("PENDING" if retryable else "FAILED", attempts, str(error), job["id"]),
    )
    logger.warning(
        "잡 실패 %s (%s) 시도 %s/%s: %s",
        job["id"],
        job["job_type"],
        attempts,
        MAX_ATTEMPTS,
        error,
    )
    if not retryable and job["resource_type"] == "ESG_REPORT" and revert_resource:
        connection.execute(
            "UPDATE esg_reports SET status='FAILED',updated_at=now() WHERE id=%s",
            (job["resource_id"],),
        )


def process_one_job() -> bool:
    with pool.connection() as connection:
        job = one(
            connection,
            """SELECT * FROM jobs WHERE status='PENDING' AND attempts<%s
                ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1""",
            (MAX_ATTEMPTS,),
        )
        if not job:
            return False
        connection.execute(
            "UPDATE jobs SET status='RUNNING',updated_at=now() WHERE id=%s", (job["id"],)
        )
        handler, revert_resource = JOB_HANDLERS.get(job["job_type"], (None, False))
        try:
            with connection.transaction():
                if not handler:
                    raise ValueError(f"unsupported job type: {job['job_type']}")
                result = handler(connection, job)
            connection.execute(
                "UPDATE jobs SET status='COMPLETED',result=%s,updated_at=now() WHERE id=%s",
                (jsonb(result), job["id"]),
            )
        except Exception as error:
            fail_job(connection, job, handler is not None, revert_resource, error)
        return True


def purge_expired() -> None:
    with pool.connection() as connection:
        prune(connection, int(datetime.now(UTC).timestamp() // 60))
        connection.execute(
            "DELETE FROM idempotency_records WHERE created_at<now()-make_interval(days => %s)",
            (settings.idempotency_retention_days,),
        )
        connection.execute(
            "DELETE FROM refresh_tokens WHERE expires_at<now()-interval '30 days' OR revoked_at<now()-interval '30 days'"
        )
        counts = privacy.purge_personal_data(connection)
        stale = privacy.purge_sessions(
            connection, expired_days=settings.visitor_session_retention_days
        )
        logger.info("개인정보 파기: %s, 만료 세션 %s건", counts, stale)


def start_worker() -> tuple[threading.Event, threading.Thread]:
    stopped = threading.Event()

    def run() -> None:
        ticks = 0
        while not stopped.wait(1):
            ticks += 1
            try:
                while not stopped.is_set() and process_one_job():
                    pass
                if ticks % PURGE_EVERY_TICKS == 0:
                    purge_expired()
            except Exception:
                logger.exception("잡 워커 순회 실패")

    thread = threading.Thread(target=run, name="festival-jobs", daemon=True)
    thread.start()
    return stopped, thread
