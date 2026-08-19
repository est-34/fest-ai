import { bad_request, unprocessable } from "../../shared/domain/errors.mjs";

export function validate_measurement_review(
  measurement,
  evidence_count,
  decision,
) {
  if (!["DRAFT", "IN_REVIEW"].includes(measurement.status)) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "승인 대기 실적만 검토할 수 있습니다.",
    );
  }
  const requirements = measurement.source_requirements || {};
  if (
    decision === "APPROVED" &&
    (!measurement.formula ||
      !measurement.unit ||
      !Object.keys(requirements).length)
  ) {
    throw unprocessable(
      "METRIC_DEFINITION_INCOMPLETE",
      "산식·단위·출처 요건이 완성된 지표만 승인할 수 있습니다.",
    );
  }
  if (
    decision === "APPROVED" &&
    measurement.evidence_required &&
    evidence_count === 0
  ) {
    throw unprocessable("EVIDENCE_REQUIRED", "필수 증빙을 연결해야 합니다.");
  }
}
