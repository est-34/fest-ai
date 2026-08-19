import { setTimeout as delay } from "node:timers/promises";
import { mask_sensitive } from "../shared/domain/text.mjs";
import { createPool } from "./db.mjs";

export const RISK_INSTRUCTION =
  "아래 검증된 축제 운영 위험 정보만 사용해 운영자용 한국어 요약을 정확히 한 문장으로 쓰세요. 점수, 이름, 연락처, 개인정보, 확인되지 않은 원인을 새로 만들지 마세요.";
export const ESG_INSTRUCTION =
  "아래 검증된 ESG 정보만 사용해 운영자 대시보드용 한국어 브리핑을 정확히 한 문장으로 쓰세요. 가장 중요한 상태와 필요한 조치 하나만 언급하고, 새로운 수치를 만들거나 계산하지 마세요.";
export const VISITOR_INSTRUCTION =
  "방문객의 질문에 아래 승인된 축제 정보만 사용해 친절하고 간결한 한국어로 답하세요. 정보에 없는 사실은 추측하지 말고, 웹이나 이전 대화의 정보는 사용하지 마세요.";
export const FESTIVAL_CONTEXT_INSTRUCTION =
  "당신은 지역축제 방문객 안내 도우미입니다. 아래 festival_context에 들어 있는 검증된 운영 데이터만 사용해 방문객 질문에 자연스러운 한국어로 답하세요.\n규칙:\n- festival_context에 있는 사실만 답하고, 수치나 시각을 새로 만들거나 추측하지 마세요.\n- 여러 시점의 혼잡 데이터가 있으면 가장 최신 값과 추세(trend)를 함께 언급하세요.\n- 안전/운영 질문에는 해결되지 않은(unresolved) 이슈를 우선 사용하세요.\n- 일정 질문에는 변경 이력이 있으면 변경된 시각을 사용하세요.\n- ESG 질문에는 현재값(current)과 목표(target)를 함께 비교해 답하세요.\n- 시설 질문에는 실제 facilities 목록에 있는 곳만 안내하세요.\n- 질문에 답할 근거가 festival_context에 없으면 모른다고 말하고 현장 안내데스크 이용을 권하세요. 개인정보, 원본 DB 행, 내부 식별자는 언급하지 마세요.";

const categories = {
  congestion: ["혼잡", "붐비", "북적", "사람 많", "괜찮"],
  ops_tickets: ["안전", "위험", "사고", "문제", "이슈"],
  programs: ["퍼레이드", "공연", "프로그램", "일정", "몇 시", "시간", "변경"],
  announcements: ["공지", "안내사항"],
  esg_measurements: ["esg", "다회용기", "재사용", "재활용", "대중교통", "목표"],
  facilities: ["화장실", "시설", "안내소", "의무실", "휴게"],
};

const env = process.env;
const wait = Number(env.ALAN_LOCK_WAIT_SECONDS ?? 2) * 1000;
globalThis.festAlanPool ??= createPool({
  max: 1,
  connectionTimeoutMillis: Math.max(wait, 10),
});
const alanPool = globalThis.festAlanPool;
const cache = new Map();
let failures = 0,
  blockedUntil = 0;
const client_id = env.ALAN_CLIENT_ID?.trim() ?? "";
const endpoint =
  env.ALAN_QUESTION_URL ||
  "https://kdt-api-function.azurewebsites.net/api/v1/question";
const timeout = () =>
  AbortSignal.timeout(
    1000 *
      (Number(env.ALAN_CONNECT_TIMEOUT_SECONDS ?? 3) +
        Number(env.ALAN_READ_TIMEOUT_SECONDS ?? 8)),
  );

async function ask(content) {
  const deadline = Date.now() + wait;
  const client = await alanPool.connect();
  try {
    await client.query("BEGIN");
    while (
      !(
        await client.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked",
          [`alan:${client_id}`],
        )
      ).rows[0].locked
    ) {
      if (Date.now() >= deadline) return null;
      await delay(50);
    }
    const reset = await fetch(
      endpoint.replace(/\/question\/?$/, "/reset-state"),
      {
        method: "DELETE",
        signal: timeout(),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id }),
      },
    );
    await reset.body?.cancel();
    if (!reset.ok && reset.status !== 404) throw new Error("Alan reset");
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ client_id, content }).toString();
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await fetch(url, { cache: "no-store", signal: timeout() });
        if (response.ok) {
          const { answer } = await response.json();
          if (typeof answer !== "string" || !answer.trim())
            throw new Error("Alan answer");
          const text = answer
            .replace(/\s+/g, " ")
            .replace(/\[(?:출처|source)\d*\]\([^)]+\)|\*\*|##/gi, "")
            .replace(/^[ *#"'-]+|[ *#"'-]+$/g, "");
          return (
            text.match(/^.*?(?<!\d)[.!?。](?!\d)/u)?.[0] ?? text.slice(0, 220)
          );
        }
        await response.body?.cancel();
        throw new Error("Alan request");
      } catch (error) {
        if (
          attempt >= Number(env.ALAN_MAX_RETRIES ?? 1) ||
          (response && response.status < 500 && response.status !== 429)
        )
          throw error;
        await delay(200 * 2 ** attempt);
      }
    }
  } finally {
    try {
      await client.query("ROLLBACK");
      client.release();
    } catch (error) {
      client.release(error);
    }
  }
}

async function generate(content) {
  if (
    env.ENABLE_EXTERNAL_AI !== "true" ||
    !client_id ||
    ["your_alan_api_key_here", "changeme", "replace_me"].includes(client_id) ||
    Date.now() < blockedUntil
  )
    return null;
  try {
    const result = await ask(content);
    failures = 0;
    return result;
  } catch {
    if (++failures >= 3) {
      blockedUntil = Date.now() + 60000;
      failures = 0;
    }
    return null;
  }
}

export async function briefing(instruction, context) {
  const prompt = `${instruction}\n\n검증된 정보:\n- ${context.join("\n- ")}`;
  const cached = cache.get(prompt);
  if (cached?.expires > Date.now()) return cached.answer;
  const answer = await generate(prompt);
  for (const [key, value] of cache)
    if (value.expires <= Date.now()) cache.delete(key);
  if (answer)
    cache.set(prompt, {
      answer,
      expires: Date.now() + Number(env.BRIEFING_CACHE_SECONDS ?? 120) * 1000,
    });
  return answer;
}

export function grounded_answer(question, sources) {
  if (!sources.length) return null;
  return briefing(
    `${VISITOR_INSTRUCTION}\n방문객 질문: ${question}`,
    sources.map(({ body }) =>
      [body.title, body.summary, body.description, body.text]
        .filter(Boolean)
        .join(" | "),
    ),
  );
}

function trend(points) {
  if (!points || points.length < 2) return "insufficient_data";
  const first = points[0],
    last = points.at(-1);
  const levels = ["QUIET", "MODERATE", "BUSY", "FULL"];
  const counts = first.people_count > 0 && last.people_count != null;
  const change = counts
    ? (last.people_count - first.people_count) / first.people_count
    : levels.indexOf(last.crowd_level) - levels.indexOf(first.crowd_level);
  if (change >= (counts ? 0.5 : 2)) return "rapidly_increasing";
  if (change >= 0.15) return "increasing";
  if (change <= -0.15) return "decreasing";
  return "stable";
}

// SQL 열을 추가해도 원문과 내부 식별자가 외부 서비스로 넘어가지 않도록 제한한다.
const contextFields = {
  congestion: [
    "area_id",
    "area_name",
    "crowd_level",
    "people_count",
    "estimated_wait_min",
    "source_type",
    "captured_at",
    "expires_at",
  ],
  ops_tickets: [
    "ticket_type",
    "title",
    "priority",
    "status",
    "area_name",
    "updated_at",
  ],
  announcements: [
    "title",
    "severity",
    "status",
    "starts_at",
    "ends_at",
    "updated_at",
  ],
  esg_measurements: [
    "metric_name",
    "category",
    "value",
    "unit",
    "target",
    "status",
    "measured_at",
  ],
  programs: [
    "slug",
    "title",
    "category",
    "area_name",
    "starts_at",
    "ends_at",
    "rescheduled",
    "updated_at",
  ],
  facilities: ["name", "facility_type", "area_name"],
};

const count = (value) =>
  value != null && Number.isInteger(Number(value)) && value >= 0
    ? Number(value)
    : null;

export function build_festival_context(rows, now = new Date()) {
  const recent = Object.groupBy(rows.congestion_recent ?? [], (s) => s.area_id);
  const { code, name, status, timezone } = rows.festival ?? {};
  const sample = rows.visitor_count_samples?.[0];
  /** @type {{source:string, issue:string}[]} */
  const data_quality = [];
  const context = {
    version: "festival-context-v1",
    generated_at: now,
    festival: { code, name, status, timezone },
    visitor_count: {
      active_sessions: count(sample?.active_sessions) ?? 0,
      created_last_24h: count(sample?.created_last_24h) ?? 0,
      ended_last_24h: count(sample?.ended_last_24h) ?? 0,
      sampled_at: sample?.sampled_at ?? null,
    },
    data_quality,
  };
  let latest = sample?.sampled_at ?? null;
  for (const [key, fields] of Object.entries(contextFields)) {
    const items = [];
    const source = key === "congestion" ? rows.congestion_samples : rows[key];
    for (const row of source ?? []) {
      const time =
        row.updated_at ?? row.measured_at ?? row.captured_at ?? row.starts_at;
      if (
        key !== "facilities" &&
        (!time || !Number.isFinite(+new Date(time)))
      ) {
        context.data_quality.push({
          source: key,
          issue: "malformed_timestamp",
        });
        continue;
      }
      if (
        key === "congestion" &&
        row.expires_at &&
        new Date(row.expires_at) <= now
      ) {
        context.data_quality.push({
          source: key,
          issue: "stale_or_malformed_sample",
        });
        continue;
      }
      const item = Object.fromEntries(
        fields.map((field) => [field, row[field] ?? null]),
      );
      if (item.title) item.title = mask_sensitive(item.title.slice(0, 120));
      if (key === "congestion") {
        item.people_count = count(item.people_count);
        item.estimated_wait_min = count(item.estimated_wait_min);
        item.trend = trend(recent[row.area_id]);
      }
      if (key === "esg_measurements") {
        item.value = Number(item.value);
        if (item.target !== null) item.target = Number(item.target);
      }
      if (time > latest) latest = time;
      if (
        time &&
        now.getTime() - time > 86400000 &&
        key !== "programs" &&
        item.status !== "ACTIVE"
      )
        context.data_quality.push({ source: key, issue: "older_than_24h" });
      items.push(item);
    }
    if (!items.length)
      context.data_quality.push({ source: key, issue: "empty_result" });
    context[key] = items;
  }
  context.source_updated_at = latest;
  return context;
}

export function selectContext(question, context) {
  const keys = Object.keys(categories);
  let selected = keys.filter((key) =>
    categories[key].some((word) => question.toLowerCase().includes(word)),
  );
  if (!selected.length)
    selected = ["congestion", "ops_tickets", "announcements"];
  const data = { ...context };
  for (const key of keys)
    if (!selected.includes(key) || !Array.isArray(data[key])) data[key] = [];
  for (
    let limit = Math.max(...selected.map((key) => data[key].length));
    limit > 0 && JSON.stringify(data).length > 2000;
    limit--
  )
    for (const key of selected) data[key] = data[key].slice(0, limit - 1);
  return data;
}

export function answer_with_festival_context(question, context) {
  if (!context || typeof context !== "object") return null;
  const data = selectContext(question, context);
  return generate(
    `${FESTIVAL_CONTEXT_INSTRUCTION}\n\n방문객 질문:\n${question}\n\nfestival_context:\n${JSON.stringify(data)}`,
  );
}
