from fastapi import APIRouter, Query, Request, Response
from psycopg.errors import UniqueViolation

from app import ai
from app.db import all_rows, jsonb, keyset, one
from app.deps import Db, IdempotencyKey, Manager, Operator, Reviewer, Scope
from app.domain import validate_measurement_review
from app.errors import bad_request, conflict, found, unprocessable
from app.http import created, cursor_params, idempotent, logged, paged, scoped, success
from app.schemas import (
    EsgReportIn,
    EvidenceIn,
    ExportIn,
    MeasurementIn,
    MeasurementPatch,
    MetricIn,
    MetricVersionIn,
    ReportPatch,
    ReviewIn,
)

router = APIRouter(tags=["admin-esg"])


@router.get("/admin/festivals/{festival_id}/esg/dashboard")
def esg_dashboard(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    category: str | None = None,
):
    rows = all_rows(
        connection,
        "WITH latest AS (\n        SELECT DISTINCT ON (metric_id) * FROM esg_metric_versions ORDER BY metric_id,version_no DESC\n      ) SELECT m.id,m.name,m.category,v.id AS metric_version_id,v.version_no,v.formula,v.unit,v.target,\n        coalesce(sum(em.value) FILTER(WHERE em.status='APPROVED'),0) AS approved_value,\n        count(em.*) FILTER(WHERE em.status IN('DRAFT','IN_REVIEW','REJECTED'))::int AS unapproved_count,\n        count(em.*) FILTER(WHERE em.status='APPROVED')::int AS approved_count,\n        CASE WHEN v.target IS NULL OR v.target=0 THEN NULL\n          ELSE round(coalesce(sum(em.value) FILTER(WHERE em.status='APPROVED'),0)/v.target*100,2) END AS achievement_rate,\n        max(em.measured_at) FILTER(WHERE em.status='APPROVED') AS latest_measurement_at\n      FROM esg_metrics m LEFT JOIN latest v ON v.metric_id=m.id\n      LEFT JOIN esg_metric_versions mv ON mv.metric_id=m.id\n      LEFT JOIN esg_measurements em ON em.metric_version_id=mv.id\n      WHERE m.festival_id=%(festival_id)s AND m.status='ACTIVE' AND (%(category)s::text IS NULL OR m.category=%(category)s)\n      GROUP BY m.id,v.id,v.version_no,v.formula,v.unit,v.target ORDER BY m.category,m.name",
        {"festival_id": festival_id, "category": category},
    )
    warnings = [
        {
            "metricId": row["id"],
            "type": "MISSING_DATA" if row["approved_count"] == 0 else "UNAPPROVED_DATA",
            "count": row["unapproved_count"],
        }
        for row in rows
        if row["approved_count"] == 0 or row["unapproved_count"] > 0
    ]
    context = [
        f"{row['name']}({row['category']}) 승인값 {row['approved_value']}{row['unit'] or ''}, 달성률 {row['achievement_rate']}%, 미승인 {row['unapproved_count']}건"
        for row in rows
    ]
    with connection.external_io():
        brief = ai.briefing(ai.ESG_INSTRUCTION, context) if context else None
    return success(
        request,
        {
            "metrics": rows,
            "dataQualityWarnings": warnings,
            "source": "APPROVED_MEASUREMENTS_ONLY",
            "aiBrief": brief,
            "externalAiUsed": brief is not None,
        },
    )


@router.get("/admin/festivals/{festival_id}/esg/metrics")
def metrics(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    rows = all_rows(
        connection,
        "SELECT m.*,coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version_no DESC)\n        FILTER(WHERE v.id IS NOT NULL),'[]') versions FROM esg_metrics m LEFT JOIN esg_metric_versions v ON v.metric_id=m.id\n        WHERE m.festival_id=%s GROUP BY m.id ORDER BY m.created_at",
        (festival_id,),
    )
    return success(request, rows)


@router.post("/admin/festivals/{festival_id}/esg/metrics", status_code=201)
def create_metric(
    festival_id: str,
    body: MetricIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "INSERT INTO esg_metrics(festival_id,name,category,created_by) VALUES(%s,%s,%s,%s) RETURNING *",
        (festival_id, body.name, body.category, user["id"]),
    )
    created(connection, request, user, festival_id, "ESG_METRIC", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/esg/metrics/{metric_id}")
def metric(
    festival_id: str, metric_id: str, request: Request, _: Scope, connection: Db, response: Response
):
    row = found(
        one(
            connection,
            "SELECT * FROM esg_metrics WHERE id=%s AND festival_id=%s",
            (metric_id, festival_id),
        )
    )
    row["versions"] = all_rows(
        connection,
        "SELECT * FROM esg_metric_versions WHERE metric_id=%s ORDER BY version_no DESC",
        (metric_id,),
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/esg/metrics/{metric_id}/versions", status_code=201)
def create_metric_version(
    festival_id: str,
    metric_id: str,
    body: MetricVersionIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    scoped(connection, "esg_metrics", metric_id, festival_id)
    row = one(
        connection,
        "INSERT INTO esg_metric_versions(metric_id,version_no,formula,unit,target,source_requirements,evidence_required,created_by)\n        SELECT %(metric_id)s,coalesce(max(version_no),0)+1,%(formula)s,%(unit)s,%(target)s,%(jsonb_source_requirements)s,%(evidence_required)s,%(created_by)s FROM esg_metric_versions WHERE metric_id=%(metric_id)s RETURNING *",
        {
            "metric_id": metric_id,
            "formula": body.formula,
            "unit": body.unit,
            "target": body.target,
            "jsonb_source_requirements": jsonb(body.source_requirements),
            "evidence_required": body.evidence_required,
            "created_by": user["id"],
        },
    )
    created(connection, request, user, festival_id, "ESG_METRIC_VERSION", row)
    return success(request, row)


@router.get("/admin/festivals/{festival_id}/esg/measurements")
def measurements(
    festival_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
    status: str | None = None,
    limit: int = Query(100, ge=1, le=200),
    cursor: str | None = None,
):
    """실적 목록. 측정 시각(measured_at, id) 키셋 커서로 자른다 — 화면 정렬 키와 같아야 이어진다."""
    rows = all_rows(
        connection,
        f"SELECT em.*,m.name AS metric_name,m.category,v.version_no,v.unit,\n        (SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)::int AS evidence_count\n        FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id JOIN esg_metrics m ON m.id=v.metric_id\n        WHERE em.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR em.status=%(status)s)\n        AND {keyset('measured_at', 'em')}\n        ORDER BY em.measured_at DESC,em.id DESC LIMIT %(limit)s",
        {"festival_id": festival_id, "status": status, **cursor_params(cursor, limit)},
    )
    rows, page = paged(rows, limit, "measured_at")
    return success(request, rows, page=page)


@router.post("/admin/festivals/{festival_id}/esg/measurements", status_code=201)
def create_measurement(
    festival_id: str,
    body: MeasurementIn,
    request: Request,
    response: Response,
    _: Scope,
    user: Operator,
    connection: Db,
    idempotency_key: IdempotencyKey = None,
):

    def work():
        if not one(
            connection,
            "SELECT 1 FROM esg_metric_versions v JOIN esg_metrics m ON m.id=v.metric_id\n            WHERE v.id=%s AND m.festival_id=%s",
            (body.metric_version_id, festival_id),
        ):
            raise bad_request("FESTIVAL_SCOPE_MISMATCH", "지표 버전이 같은 축제에 속하지 않습니다.")
        try:
            row = one(
                connection,
                "INSERT INTO esg_measurements(festival_id,metric_version_id,value,source_type,source_ref,dedupe_key,\n                measured_at,supersedes_id,created_by) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
                (
                    festival_id,
                    body.metric_version_id,
                    body.value,
                    body.source_type,
                    body.source_ref,
                    body.dedupe_key,
                    body.measured_at,
                    body.supersedes_id,
                    user["id"],
                ),
            )
        except UniqueViolation as error:
            raise conflict(
                "DUPLICATE_MEASUREMENT", "같은 지표 버전과 중복 키의 실적이 이미 존재합니다."
            ) from error
        created(connection, request, user, festival_id, "ESG_MEASUREMENT", row)
        return (201, row)

    return idempotent(
        connection,
        request,
        response,
        key=idempotency_key,
        scope=f"esg-measurement:{festival_id}",
        body=body.model_dump(),
        work=work,
    )


@router.get("/admin/festivals/{festival_id}/esg/measurements/{measurement_id}")
def measurement(
    festival_id: str,
    measurement_id: str,
    request: Request,
    _: Scope,
    connection: Db,
    response: Response,
):
    row = found(
        one(
            connection,
            "SELECT em.*,to_jsonb(v) metric_version FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id\n        WHERE em.id=%s AND em.festival_id=%s",
            (measurement_id, festival_id),
        )
    )
    row["evidence"] = all_rows(
        connection,
        "SELECT * FROM esg_evidence WHERE measurement_id=%s ORDER BY created_at",
        (measurement_id,),
    )
    row["reviews"] = all_rows(
        connection,
        "SELECT * FROM esg_reviews WHERE measurement_id=%s ORDER BY created_at",
        (measurement_id,),
    )
    return success(request, row)


@router.patch("/admin/festivals/{festival_id}/esg/measurements/{measurement_id}")
def patch_measurement(
    festival_id: str,
    measurement_id: str,
    body: MeasurementPatch,
    request: Request,
    _: Scope,
    user: Operator,
    connection: Db,
    response: Response,
):
    before = one(
        connection,
        "SELECT * FROM esg_measurements WHERE id=%s AND festival_id=%s",
        (measurement_id, festival_id),
    )
    row = one(
        connection,
        "UPDATE esg_measurements SET value=coalesce(%s,value),source_type=coalesce(%s,source_type),\n        source_ref=coalesce(%s,source_ref),measured_at=coalesce(%s,measured_at),updated_at=now()\n        WHERE id=%s AND festival_id=%s AND status IN('DRAFT','REJECTED') RETURNING *",
        (
            body.value,
            body.source_type,
            body.source_ref,
            body.measured_at,
            measurement_id,
            festival_id,
        ),
    )
    if not row:
        raise bad_request("IMMUTABLE_APPROVED_MEASUREMENT", "승인 전 실적만 수정할 수 있습니다.")
    logged(
        connection,
        request,
        user,
        festival_id,
        "UPDATE",
        "ESG_MEASUREMENT",
        measurement_id,
        before_data=before,
        after_data=row,
    )
    return success(request, row)


@router.post(
    "/admin/festivals/{festival_id}/esg/measurements/{measurement_id}/evidence", status_code=201
)
def add_evidence(
    festival_id: str,
    measurement_id: str,
    body: EvidenceIn,
    request: Request,
    _: Scope,
    user: Operator,
    connection: Db,
    response: Response,
):
    if not one(
        connection,
        "SELECT 1 FROM esg_measurements WHERE id=%s AND festival_id=%s AND status NOT IN('APPROVED','SUPERSEDED')",
        (measurement_id, festival_id),
    ):
        raise bad_request(
            "IMMUTABLE_APPROVED_MEASUREMENT", "승인 전 실적에만 증빙을 추가할 수 있습니다."
        )
    row = one(
        connection,
        "INSERT INTO esg_evidence(measurement_id,file_id,file_hash,evidence_type,issued_at) VALUES(%s,%s,%s,%s,%s) RETURNING *",
        (measurement_id, body.file_id, body.file_hash, body.evidence_type, body.issued_at),
    )
    created(connection, request, user, festival_id, "ESG_EVIDENCE", row)
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/esg/measurements/{measurement_id}/reviews")
def review_measurement(
    festival_id: str,
    measurement_id: str,
    body: ReviewIn,
    request: Request,
    _: Scope,
    user: Reviewer,
    connection: Db,
    response: Response,
):
    row = found(
        one(
            connection,
            "SELECT em.*,v.formula,v.unit,v.source_requirements,v.evidence_required,\n        (SELECT count(*) FROM esg_evidence e WHERE e.measurement_id=em.id)::int evidence_count\n        FROM esg_measurements em JOIN esg_metric_versions v ON v.id=em.metric_version_id WHERE em.id=%s AND em.festival_id=%s",
            (measurement_id, festival_id),
        )
    )
    validate_measurement_review(row, row["evidence_count"], body.decision)
    connection.execute(
        "INSERT INTO esg_reviews(measurement_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)",
        (measurement_id, user["id"], body.decision, body.comment),
    )
    updated = one(
        connection,
        "UPDATE esg_measurements SET status=%s,updated_at=now() WHERE id=%s RETURNING *",
        (body.decision, measurement_id),
    )
    if body.decision == "APPROVED" and updated["supersedes_id"]:
        connection.execute(
            "UPDATE esg_measurements SET status='SUPERSEDED',updated_at=now() WHERE id=%s AND status='APPROVED'",
            (updated["supersedes_id"],),
        )
    logged(
        connection,
        request,
        user,
        festival_id,
        body.decision,
        "ESG_MEASUREMENT",
        measurement_id,
        after_data=updated,
    )
    return success(request, updated)


@router.get("/admin/festivals/{festival_id}/esg/reports")
def reports(festival_id: str, request: Request, _: Scope, connection: Db, response: Response):
    return success(
        request,
        all_rows(
            connection,
            "SELECT * FROM esg_reports WHERE festival_id=%s ORDER BY created_at DESC",
            (festival_id,),
        ),
    )


@router.post("/admin/festivals/{festival_id}/esg/reports", status_code=202)
def create_report(
    festival_id: str,
    body: EsgReportIn,
    request: Request,
    response: Response,
    _: Scope,
    user: Manager,
    connection: Db,
    idempotency_key: IdempotencyKey = None,
):
    if body.period.from_ >= body.period.to:
        raise bad_request("VALIDATION_ERROR", "보고 기간을 확인해 주세요.")

    def work():
        report = one(
            connection,
            "INSERT INTO esg_reports(festival_id,title,period_from,period_to,compare_with_festival_id,format,created_by)\n            VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (
                festival_id,
                body.title,
                body.period.from_,
                body.period.to,
                body.compare_with_festival_id,
                body.format,
                user["id"],
            ),
        )
        job = one(
            connection,
            "INSERT INTO jobs(festival_id,job_type,resource_type,resource_id) VALUES(%s,'GENERATE_ESG_REPORT','ESG_REPORT',%s) RETURNING *",
            (festival_id, report["id"]),
        )
        logged(
            connection,
            request,
            user,
            festival_id,
            "GENERATE",
            "ESG_REPORT",
            str(report["id"]),
            after_data={"jobId": str(job["id"])},
        )
        return (202, {"reportId": report["id"], "jobId": job["id"], "status": "GENERATING"})

    return idempotent(
        connection,
        request,
        response,
        key=idempotency_key,
        scope=f"esg-report:{festival_id}",
        body=body.model_dump(),
        work=work,
    )


@router.get("/admin/festivals/{festival_id}/esg/reports/{report_id}")
def report(
    festival_id: str, report_id: str, request: Request, _: Scope, connection: Db, response: Response
):
    return success(
        request,
        found(
            one(
                connection,
                "SELECT * FROM esg_reports WHERE id=%s AND festival_id=%s",
                (report_id, festival_id),
            )
        ),
    )


@router.patch("/admin/festivals/{festival_id}/esg/reports/{report_id}")
def patch_report(
    festival_id: str,
    report_id: str,
    body: ReportPatch,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    row = one(
        connection,
        "UPDATE esg_reports SET edit_metadata=%s,updated_at=now() WHERE id=%s AND festival_id=%s AND status='DRAFT' RETURNING *",
        (jsonb(body.edit_metadata), report_id, festival_id),
    )
    if not row:
        raise bad_request("INVALID_STATE_TRANSITION", "초안 보고서만 편집할 수 있습니다.")
    logged(
        connection, request, user, festival_id, "UPDATE", "ESG_REPORT", report_id, after_data=row
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/esg/reports/{report_id}/approve")
def approve_report(
    festival_id: str,
    report_id: str,
    request: Request,
    _: Scope,
    user: Reviewer,
    connection: Db,
    response: Response,
):
    report = found(
        one(
            connection,
            "SELECT created_by,status FROM esg_reports WHERE id=%s AND festival_id=%s",
            (report_id, festival_id),
        )
    )
    if str(report["created_by"]) == str(user["id"]):
        raise unprocessable(
            "AUTHOR_CANNOT_FINAL_APPROVE", "작성자는 자신이 만든 보고서를 승인할 수 없습니다."
        )
    row = one(
        connection,
        "UPDATE esg_reports SET status='APPROVED',updated_at=now() WHERE id=%s AND festival_id=%s AND status='DRAFT' RETURNING *",
        (report_id, festival_id),
    )
    if not row:
        raise bad_request("INVALID_STATE_TRANSITION", "초안 보고서만 승인할 수 있습니다.")
    logged(
        connection, request, user, festival_id, "APPROVED", "ESG_REPORT", report_id, after_data=row
    )
    return success(request, row)


@router.post("/admin/festivals/{festival_id}/esg/reports/{report_id}/exports", status_code=202)
def export_report(
    festival_id: str,
    report_id: str,
    body: ExportIn,
    request: Request,
    _: Scope,
    user: Manager,
    connection: Db,
    response: Response,
):
    if not one(
        connection,
        "SELECT 1 FROM esg_reports WHERE id=%s AND festival_id=%s AND status='APPROVED'",
        (report_id, festival_id),
    ):
        raise bad_request("INVALID_STATE_TRANSITION", "승인된 보고서만 내보낼 수 있습니다.")
    job = one(
        connection,
        "INSERT INTO jobs(festival_id,job_type,resource_type,resource_id,status,result)\n        VALUES(%s,'EXPORT_ESG_REPORT','ESG_REPORT',%s,'PENDING',%s) RETURNING *",
        (festival_id, report_id, jsonb({"format": body.format})),
    )
    logged(
        connection,
        request,
        user,
        festival_id,
        "EXPORT",
        "ESG_REPORT",
        report_id,
        after_data={"jobId": str(job["id"]), "format": body.format},
    )
    return success(request, {"jobId": job["id"], "status": job["status"]})
