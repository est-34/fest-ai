import { bad_request, unprocessable } from "../../shared/domain/errors.mjs";

export function supported_language(requested, supported, fallback) {
  const language = (requested || fallback).toLowerCase().split("-")[0];
  return supported.includes(language) ? language : fallback;
}

export function validate_content_review(version, reviewer_id, decision) {
  if (version.status !== "IN_REVIEW") {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "검수 중인 버전만 승인 또는 반려할 수 있습니다.",
    );
  }
  if (
    decision === "APPROVED" &&
    version.author_id === reviewer_id &&
    version.content_type !== "ANNOUNCEMENT"
  ) {
    throw unprocessable(
      "AUTHOR_CANNOT_FINAL_APPROVE",
      "작성자는 자신의 콘텐츠를 최종 승인할 수 없습니다.",
    );
  }
}
