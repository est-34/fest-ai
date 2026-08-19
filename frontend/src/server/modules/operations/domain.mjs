import { bad_request } from "../../shared/domain/errors.mjs";

const TICKET_TRANSITIONS = {
  OPEN: ["ASSIGNED"],
  ASSIGNED: ["IN_PROGRESS"],
  IN_PROGRESS: ["RESOLVED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: [],
};

export function validate_ticket_transition(current, target, note = null) {
  if (!(TICKET_TRANSITIONS[current] ?? []).includes(target)) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      `${current}에서 ${target}(으)로 전이할 수 없습니다.`,
    );
  }
  if (target === "CLOSED" && !(note || "").trim()) {
    throw bad_request("CLOSE_REASON_REQUIRED", "완료 사유가 필요합니다.");
  }
  if (
    current === "RESOLVED" &&
    target === "IN_PROGRESS" &&
    !(note || "").trim()
  ) {
    throw bad_request("REOPEN_REASON_REQUIRED", "재처리 사유가 필요합니다.");
  }
}

const RISK_ACTIONS = {
  crowding: "혼잡 구역에 안전 인력을 추가하고 우회 동선을 안내해 주세요.",
  safety_incidents: "진행 중인 안전 사고를 우선 처리해 주세요.",
  unresolved_safety_complaints:
    "미해결 안전 민원을 처리한 뒤 위험도를 낮춰 주세요.",
  staffing_gap: "예비 인력을 해당 구역에 재배치해 주세요.",
  schedule_change:
    "변경된 일정을 현장 담당자와 확인한 뒤 방문객 공지를 게시해 주세요.",
  abnormal_crowd_surge:
    "급증 구역에 즉시 안전 인력을 배치하고 우회·대기 안내를 방문객에게 보내 주세요.",
};

const ABNORMAL_SURGE_TYPE = "abnormal_crowd_surge";

const RISK_POINTS = {
  safety_incidents: [35, 15],
  unresolved_safety_complaints: [30, 15],
  staffing_gap: [25, 10],
  schedule_change: [20, 20],
  [ABNORMAL_SURGE_TYPE]: [40, 20],
};

export function risk_points(signal) {
  const value = Number(signal.value);
  const threshold = Number(signal.threshold ?? 0);
  if (signal.type === "crowding") {
    return value >= 90 ? 45 : value >= threshold ? 30 : 10;
  }
  const [over, under] = RISK_POINTS[signal.type] ?? [10, 10];
  return value > threshold ? over : under;
}

export function risk_alerts(signals) {
  return signals
    .filter((signal) => signal.type === ABNORMAL_SURGE_TYPE)
    .map(
      (signal) =>
        `${signal.area_name || signal.area_id || "구역 미상"} 구역: ${signal.window_minutes ?? 10}분 내 혼잡도가 ${Number(signal.value)}단계 급증했습니다.`,
    );
}

export function risk_brief(signals) {
  if (!signals.length) {
    return {
      risk_level: "INSUFFICIENT_DATA",
      risk_score: 0,
      evidence: [],
      alerts: [],
      summary: "위험도를 판단할 만한 운영 데이터가 없습니다.",
      reasons: ["혼잡·민원·일정·인력 신호가 수집되지 않았습니다."],
      recommended_actions: [
        "현장 보고와 운영 기록을 갱신한 뒤 다시 확인해 주세요.",
      ],
      operator_notes: ["규칙 기반 결과이며, 공지 전 현장 확인이 필요합니다."],
      policy_version: "risk-v1",
    };
  }
  const score = Math.min(
    100,
    signals.reduce((total, signal) => total + risk_points(signal), 0),
  );
  const level = score >= 75 ? "CRITICAL" : score >= 40 ? "WARNING" : "NORMAL";
  const types = [...new Set(signals.map((signal) => signal.type))].sort();
  const actions = types
    .filter((name) => Object.hasOwn(RISK_ACTIONS, name))
    .map((name) => RISK_ACTIONS[name]);
  return {
    risk_level: level,
    risk_score: score,
    evidence: signals,
    alerts: risk_alerts(signals),
    summary: `검증된 신호 ${types.join(", ")} 기준 위험도는 ${level}(점수 ${score})입니다.`,
    reasons: signals.map(
      (signal) =>
        `${signal.type} 값 ${signal.value}을(를) 임계값 ${signal.threshold}과(와) 비교했습니다.`,
    ),
    recommended_actions: actions.length
      ? actions
      : ["운영 신호를 계속 관찰해 주세요."],
    operator_notes: ["규칙 기반 결과이며, 공지 전 현장 확인이 필요합니다."],
    policy_version: "risk-v1",
  };
}

const radians = (degrees) => (degrees * Math.PI) / 180;

export function distance_meters(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((value) => value == null)) {
    return null;
  }
  const [phi1, phi2] = [radians(Number(lat1)), radians(Number(lat2))];
  const hav =
    Math.sin(radians(Number(lat2) - Number(lat1)) / 2) ** 2 +
    Math.cos(phi1) *
      Math.cos(phi2) *
      Math.sin(radians(Number(lon2) - Number(lon1)) / 2) ** 2;
  return Number(
    (6371000 * 2 * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav))).toFixed(0),
  );
}

export function score_business(
  business,
  latitude = null,
  longitude = null,
  category = null,
) {
  let score = 0.25;
  const reasons = ["영업 중인 승인 업체입니다."];
  if (category && business.category === category) {
    score += 0.25;
    reasons.push("요청한 업종과 일치합니다.");
  }
  if (business.coupon_available) {
    score += 0.15;
    reasons.push("사용 가능한 쿠폰이 있습니다.");
  }
  if (business.esg_participating) {
    score += 0.1;
    reasons.push("ESG·지역상생 프로그램 참여 업체입니다.");
  }
  const distance = distance_meters(
    latitude,
    longitude,
    business.latitude,
    business.longitude,
  );
  if (distance !== null && distance < 1000) {
    score += 0.25 * (1 - distance / 1000);
    reasons.push(`현재 위치에서 약 ${distance}m 거리입니다.`);
  }
  return {
    business_id: business.id,
    name: business.name,
    category: business.category,
    score: Number(Math.min(score, 1.0).toFixed(2)),
    reasons,
    is_sponsored: Boolean(business.is_sponsored),
    distance_meters: distance,
    area_id: business.area_id ? business.area_id : null,
    area_name: business.area_name,
  };
}

export function classify_issue(text, priority) {
  const topics = {
    SAFETY: /사고|위험|다침|미끄|화재|응급/,
    CROWD: /혼잡|대기|줄|붐비/,
    FACILITY: /화장실|시설|수유|주차|그늘/,
    GUIDANCE: /안내|표지|길|위치/,
  };
  const topic =
    Object.keys(topics).find((key) => topics[key].test(text)) ?? "OTHER";
  return {
    topic,
    sentiment: /불편|부족|고장|사고|위험|불만/.test(text)
      ? "NEGATIVE"
      : "NEUTRAL",
    urgent: priority === "EMERGENCY" || topic === "SAFETY",
  };
}

export function recommendation_bias(
  events,
  businessLimit = 0.6,
  categoryLimit = 0.75,
) {
  const businesses = new Map();
  const categories = new Map();
  let total = 0;
  let sponsored = 0;
  for (const { response_snapshot: snapshot } of events) {
    for (const group of ["items", "sponsored_items"]) {
      if (!Array.isArray(snapshot?.[group])) continue;
      for (const item of snapshot[group]) {
        const id = String(item?.business_id || "").trim();
        if (!id) continue;
        const category = item.category || "UNKNOWN";
        const business = businesses.get(id) ?? {
          business_id: id,
          total_exposures: 0,
          sponsored_exposures: 0,
        };
        business.name = item.name || id;
        business.category = category;
        business.total_exposures++;
        if (group === "sponsored_items" || item.is_sponsored) {
          business.sponsored_exposures++;
          sponsored++;
        }
        businesses.set(id, business);
        const entry = categories.get(category) ?? {
          category,
          total_exposures: 0,
        };
        entry.total_exposures++;
        categories.set(category, entry);
        total++;
      }
    }
  }
  let over = false;
  function summarize(map, limit) {
    return [...map.values()]
      .sort((a, b) => b.total_exposures - a.total_exposures)
      .map((row) => {
        const exposure_share = Number((row.total_exposures / total).toFixed(4));
        if (exposure_share > limit) over = true;
        return {
          ...row,
          exposure_share,
          is_over_threshold: exposure_share > limit,
        };
      });
  }
  const business_exposures = summarize(businesses, businessLimit);
  const category_exposures = summarize(categories, categoryLimit);
  const [status, summary, action] = !total
    ? [
        "INSUFFICIENT_DATA",
        "편향을 판단할 추천 노출 기록이 없습니다.",
        "추천 트래픽이 쌓인 뒤 다시 점검해 주세요.",
      ]
    : over
      ? [
          "WARNING",
          "일부 업체 또는 업종의 노출이 임계값을 넘었습니다.",
          "임계값을 넘은 대상의 노출 사유를 확인하고 필요하면 노출 순환 정책을 조정해 주세요.",
        ]
      : [
          "PASS",
          "임계값을 넘는 노출 쏠림이 없습니다.",
          "주간 편향 점검을 계속 유지해 주세요.",
        ];
  return {
    status,
    summary,
    checked_event_count: events.length,
    total_exposures: total,
    sponsored_exposures: sponsored,
    business_exposures,
    category_exposures,
    thresholds: {
      max_business_exposure_share: businessLimit,
      max_category_exposure_share: categoryLimit,
    },
    recommended_actions: [action],
  };
}
