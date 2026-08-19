import { Result } from "../../../shared/application/results.mjs";
import { bad_request } from "../../../shared/domain/errors.mjs";
import { published_festival } from "../../festival/api.mjs";
import { recommendation_bias, risk_brief, score_business } from "../domain.mjs";

const RECOMMENDATION_POLICY = "biz-rec-v1";
const SCHEDULE_CHANGE_HOURS = 24;
const SPONSORED_LIMIT = 3;
const SURGE_LOOKBACK_MINUTES = 30;
const SURGE_WINDOW_MINUTES = 10;

export async function dashboard({
  festival_id,
  uow,
  areaId: area_id,
  timeFrom: time_from,
  timeTo: time_to,
}) {
  const filters = { festival_id, area_id, time_from, time_to };
  const stats = await uow.insights.findDashboardStats(filters);
  const crowd = await uow.insights.listDashboardCrowd(filters);
  const languages = await uow.insights.listDashboardLanguages(filters);
  return Result({
    stats,
    crowd,
    languages,
    updatedAt: crowd
      .map((row) => row.captured_at)
      .reduce((latest, date) => Math.max(date, latest), null),
    sources: [
      "visitor_sessions",
      "bookings",
      "ops_tickets",
      "crowd_snapshots",
      "coupon_issues",
      "point_ledger",
    ],
    filters: { areaId: area_id, timeFrom: time_from, timeTo: time_to },
  });
}

export async function admin_risk_brief({ festival_id, uow, include_resolved }) {
  const signals = await uow.insights.collectRiskSignals(
    festival_id,
    include_resolved,
    SCHEDULE_CHANGE_HOURS,
    SURGE_LOOKBACK_MINUTES,
    SURGE_WINDOW_MINUTES,
  );
  const brief = risk_brief(signals);
  await uow.commit();
  const summary = signals.length
    ? await uow.ai.briefing(uow.ai.RISK_INSTRUCTION, brief.reasons)
    : null;
  return Result({
    ...brief,
    festival_id,
    summary: summary || brief.summary,
    external_ai_used: summary !== null,
    source_updated_at: signals
      .map((signal) => signal.source_updated_at)
      .reduce((latest, date) => Math.max(date, latest), null),
    include_resolved,
  });
}

export async function admin_recommendation_bias({
  festival_id,
  uow,
  window_days,
  max_business_share,
  max_category_share,
}) {
  const events = await uow.insights.listRecommendationEvents(
    festival_id,
    window_days,
  );
  const audit = recommendation_bias(
    events,
    max_business_share,
    max_category_share,
  );
  return Result({ ...audit, festival_id, window_days });
}

export async function business_recommendations({
  festival_code,
  uow,
  latitude,
  longitude,
  category,
  limit,
  accessibility_required,
}) {
  if ((latitude === null) !== (longitude === null)) {
    throw bad_request(
      "VALIDATION_ERROR",
      "latitude와 longitude는 함께 입력해야 합니다.",
    );
  }
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.insights.listRecommendableBusinesses(
    festival.id,
    category,
    accessibility_required,
  );
  const scored = rows
    .map((row) => score_business(row, latitude, longitude, category))
    .sort(
      (a, b) => b.score - a.score || a.business_id.localeCompare(b.business_id),
    );
  const result = {
    festival_id: festival.id,
    items: scored.filter((item) => !item.is_sponsored).slice(0, limit),
    sponsored_items: scored
      .filter((item) => item.is_sponsored)
      .slice(0, Math.min(limit, SPONSORED_LIMIT)),
    recommendation_policy_version: RECOMMENDATION_POLICY,
  };
  await uow.insights.insertRecommendationEvent(
    festival.id,
    { latitude, longitude, category, limit, accessibility_required },
    result,
    RECOMMENDATION_POLICY,
  );
  return Result(result);
}
