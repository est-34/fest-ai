import { logged } from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  found,
} from "../../../shared/domain/errors.mjs";
import {
  ANONYMIZE_ON_SESSION_PURGE,
  CONSENT_ITEMS,
  PRIVACY_EXCLUDED,
  RETENTION_POLICY,
  WITHDRAWABLE,
} from "../domain.mjs";

export async function delete_rows(uow, table, ids, path = []) {
  if (!ids.length) return 0;
  const children = await uow.privacy.findForeignKeyChildren(table);
  for (const child of children) {
    const { table_name: child_table, column_name: column } = child;
    if (path.includes(child_table) || child_table === table) continue;
    if (await uow.privacy.tableHasIdColumn(child_table)) {
      const child_ids = await uow.privacy.findChildIds(
        child_table,
        column,
        ids,
      );
      await delete_rows(uow, child_table, child_ids, [...path, table]);
    } else {
      await uow.privacy.deleteByColumn(child_table, column, ids);
    }
  }
  return await uow.privacy.deleteByIds(table, ids);
}

export async function delete_ai_logs(uow, visitor_id) {
  const ids = await uow.privacy.findAiConversationIdsByVisitor(visitor_id);
  return await delete_rows(uow, "ai_conversations", ids);
}

export async function purge_sessions(
  uow,
  visitor_id = null,
  expired_days = null,
) {
  const ids = await uow.privacy.findSessionIdsToPurge(visitor_id, expired_days);
  if (!ids.length) return 0;
  for (const table of ANONYMIZE_ON_SESSION_PURGE) {
    await uow.privacy.anonymizeSessionReference(table, ids);
  }
  return await delete_rows(uow, "visitor_sessions", ids);
}

export async function purge_personal_data(uow) {
  const counts = {};
  counts.AI_LOG = await delete_rows(
    uow,
    "ai_conversations",
    await uow.privacy.findExpiredAiConversationIds(),
  );
  counts.SURVEY_RESPONSE = await delete_rows(
    uow,
    "survey_responses",
    await uow.privacy.findExpiredSurveyResponseIds(),
  );
  counts.BUSINESS_SALES = await uow.privacy.deleteExpiredBusinessSales();
  counts.VISITOR_SESSION = await purge_sessions(uow);
  counts.LOCATION_RECORD = await uow.privacy.deleteExpiredRecommendationEvents(
    uow.policy.recommendation_event_retention_days,
  );
  counts.MERCHANT_ACCOUNT = await uow.privacy.purgeInactiveMerchantAccounts();
  if (Object.values(counts).some(Boolean)) {
    await uow.audit.record({
      festival_id: null,
      actor_id: null,
      action: "PURGE",
      resource_type: "PERSONAL_DATA",
      resource_id: null,
      request_id: `job_${uow.tokens.random_uuid()}`,
      after_data: counts,
    });
  }
  return counts;
}

export async function record_identity(uow, festival_id, session_id, context) {
  const key = uow.tokens.device_key(
    context.user_agent || "",
    context.client_ip,
    uow.policy.jwt_secret,
  );
  const prior = await uow.privacy.countPriorIdentityEvents(festival_id, key);
  const event_type = prior ? "REISSUED" : "ISSUED";
  await uow.privacy.insertIdentityEvent(
    festival_id,
    session_id,
    key,
    event_type,
    prior,
  );
  return { eventType: event_type, priorSessionCount: prior };
}

export async function privacy_notice({ visitor, uow }) {
  const session = await uow.privacy.findSessionConsents(visitor.id);
  return Result({
    items: CONSENT_ITEMS,
    consents: session.consents,
    retentionPolicy: RETENTION_POLICY,
  });
}

export async function update_consents({ body, visitor, uow }) {
  const unknown = Object.keys(body.consents).filter(
    (key) => !CONSENT_ITEMS.some((item) => item.key === key),
  );
  if (unknown.length) {
    throw bad_request(
      "UNKNOWN_CONSENT_ITEM",
      `정의되지 않은 수집 항목입니다: ${[...new Set(unknown)].sort().join(", ")}`,
    );
  }
  const locked = [
    ...new Set(
      Object.entries(body.consents)
        .filter(([key, granted]) => !granted && !WITHDRAWABLE.includes(key))
        .map(([key]) => key),
    ),
  ];
  if (locked.length) {
    throw bad_request(
      "CONSENT_REQUIRED",
      "서비스 제공에 필요한 항목은 철회할 수 없습니다. 이용을 중단하려면 방문 세션을 종료해 주세요.",
    );
  }
  const row = await uow.privacy.mergeSessionConsents(visitor.id, body.consents);
  const purged = {};
  if (body.consents.aiLog === false) {
    purged.aiLog = await delete_ai_logs(uow, visitor.id);
  }
  return Result({ consents: row.consents, purged });
}

export async function my_privacy_requests({ visitor, uow }) {
  return Result(await uow.privacy.listVisitorPrivacyRequests(visitor.id));
}

export async function create_privacy_request({ body, visitor, uow }) {
  if (
    await uow.privacy.hasActivePrivacyRequest(visitor.id, body.request_type)
  ) {
    throw conflict(
      "DUPLICATE_ACTION",
      "같은 유형의 요구가 이미 처리 중입니다.",
    );
  }
  const row = await uow.privacy.insertPrivacyRequest(
    visitor.festival_id,
    visitor.id,
    body.request_type,
    body.detail,
  );
  return Result(
    {
      ...row,
      excluded: ["설문 응답(익명 처리되어 응답자를 특정할 수 없습니다)"],
    },
    { status: 201 },
  );
}

export async function privacy_policy({ uow }) {
  const last_purge = await uow.privacy.findLastPurgeAudit();
  return Result({
    retentionPolicy: RETENTION_POLICY,
    consentItems: CONSENT_ITEMS,
    purgeSchedule: "1시간마다 자동 실행",
    lastPurge: last_purge,
  });
}

export async function privacy_requests({ festival_id, status, uow }) {
  return Result(
    await uow.privacy.listFestivalPrivacyRequests(festival_id, status),
  );
}

export async function handle_privacy_request({
  festival_id,
  privacy_request_id,
  body,
  context,
  user,
  uow,
}) {
  const before = found(
    await uow.privacy.lockPrivacyRequest(privacy_request_id, festival_id),
  );
  if (["COMPLETED", "REJECTED"].includes(before.status)) {
    throw bad_request("INVALID_STATE_TRANSITION", "이미 종결된 요구입니다.");
  }
  /** @type {any} */
  let result = null;
  if (body.status === "COMPLETED") {
    if (!before.visitor_session_id) {
      throw bad_request(
        "SUBJECT_NOT_IDENTIFIABLE",
        "식별자가 없어 대상 데이터를 특정할 수 없습니다.",
      );
    }
    const summary = await uow.privacy.summarizeSessionData(
      before.visitor_session_id,
    );
    result = { collected: summary, excluded: PRIVACY_EXCLUDED };
    if (before.request_type === "DELETE") {
      await uow.privacy.detachPrivacyRequestSession(privacy_request_id);
      result.deletedRows = await purge_sessions(uow, before.visitor_session_id);
    }
  }
  const row = await uow.privacy.updatePrivacyRequest(
    privacy_request_id,
    body.status,
    body.note,
    result,
    user.id,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    body.status,
    "PRIVACY_REQUEST",
    privacy_request_id,
    { before_data: before, after_data: row },
  );
  return Result(row);
}

export async function run_privacy_purge({ festival_id, context, user, uow }) {
  const counts = await purge_personal_data(uow);
  await logged(
    uow,
    context,
    user,
    festival_id,
    "PURGE_MANUAL",
    "PERSONAL_DATA",
    null,
    { after_data: counts },
  );
  return Result({ purged: counts, policy: RETENTION_POLICY });
}

export async function visitor_identity({ festival_id, uow }) {
  const suspects = await uow.privacy.findVisitorIdentitySuspects(festival_id);
  const totals = await uow.privacy.findVisitorIdentityTotals(festival_id);
  return Result({ totals, suspects });
}
