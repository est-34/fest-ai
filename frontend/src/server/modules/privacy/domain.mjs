export const CONSENT_ITEMS = [
  {
    key: "identifier",
    label: "방문객 익명 식별자",
    featureId: "VIS-11",
    withdrawable: false,
    basis:
      "예약·쿠폰·포인트의 1인당 한도와 중복 발급을 판정하기 위해 필요합니다.",
    retention: "축제 종료 후 30일",
  },
  {
    key: "location",
    label: "코스·상권 추천 위치",
    featureId: "VIS-03·BIZ-03",
    withdrawable: true,
    basis: "현재 위치 주변의 코스와 참여업체를 추천하는 데만 사용합니다.",
    retention: "추천 생성 즉시 파기(확인자료만 6개월 보관)",
  },
  {
    key: "aiLog",
    label: "AI 질의·응답 기록",
    featureId: "AI-03",
    withdrawable: true,
    basis: "잘못된 답변 신고와 안전 검수에 사용합니다.",
    retention: "90일",
  },
  {
    key: "survey",
    label: "설문 응답",
    featureId: "VIS-10",
    withdrawable: false,
    basis: "익명으로 수집해 만족도 집계와 결과 보고서에 사용합니다.",
    retention: "축제 종료 후 1년",
    notice:
      "설문 응답은 제출 이후 응답자를 식별할 수 없어 열람·삭제 요구 대상에서 제외됩니다.",
  },
];

export const WITHDRAWABLE = [
  ...new Set(
    CONSENT_ITEMS.filter((item) => item.withdrawable).map((item) => item.key),
  ),
];

export const RETENTION_POLICY = [
  {
    key: "AI_LOG",
    label: "AI 질의·응답 로그",
    featureId: "AI-03",
    retention: "90일",
    mode: "AUTO",
  },
  {
    key: "SURVEY_RESPONSE",
    label: "설문 응답",
    featureId: "VIS-10",
    retention: "축제 종료 후 1년",
    mode: "AUTO",
  },
  {
    key: "BUSINESS_SALES",
    label: "업체 매출 데이터",
    featureId: "BIZ-04",
    retention: "축제 종료 후 1년(동의 철회 시 즉시)",
    mode: "AUTO",
  },
  {
    key: "VISITOR_SESSION",
    label: "방문객 익명 식별자",
    featureId: "VIS-11",
    retention: "축제 종료 후 30일",
    mode: "AUTO",
  },
  {
    key: "LOCATION_RECORD",
    label: "개인위치정보 확인자료",
    featureId: "VIS-03·BIZ-03",
    retention: "6개월",
    mode: "AUTO",
  },
  {
    key: "MERCHANT_ACCOUNT",
    label: "상인 계정",
    featureId: "BIZ-05",
    retention: "비활성화 후 1년",
    mode: "AUTO",
  },
  {
    key: "BOOKING_CONTACT",
    label: "예약 최소 연락정보",
    featureId: "VIS-06",
    retention: "해당 회차 종료 후 7일",
    mode: "NOT_COLLECTED",
  },
  {
    key: "AUDIT_LOG",
    label: "감사 로그",
    featureId: "OPS-09",
    retention: "2년",
    mode: "MANUAL",
  },
];

export const ANONYMIZE_ON_SESSION_PURGE = [
  "survey_responses",
  "business_events",
];

export const PRIVACY_EXCLUDED = [
  "설문 응답(VIS-10) — 제출 이후 응답자를 특정할 수 없어 보유기간 경과 시 일괄 파기만 적용합니다.",
];
