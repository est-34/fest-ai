import { bad_request, conflict } from "../domain/errors.mjs";
import { Result } from "./results.mjs";

// 기존 레코드의 정렬 순서와 JSON 공백을 유지한다.
export function canonical(value, path = "") {
  if (
    typeof value === "string" &&
    [".measured_at", ".occurred_at", ".period.from_", ".period.to"].includes(
      path,
    )
  ) {
    // 기존 datetime 문자열은 UTC 오프셋과 6자리 마이크로초를 사용한다.
    const date = value
      .replace("T", " ")
      .replace(/Z$|-00:00$/, "+00:00")
      .replace(/( \d\d:\d\d)(?=$|[+-])/, "$1:00")
      .replace(/\.(\d+)/, (_, digits) => {
        const micros = digits.slice(0, 6).padEnd(6, "0");
        return micros === "000000" ? "" : `.${micros}`;
      });
    return JSON.stringify(date);
  }
  if (path === ".value" && typeof value === "number") {
    const magnitude = Math.abs(value);
    if (magnitude >= 1e16 || (magnitude > 0 && magnitude < 1e-4))
      return value.toExponential().replace(/e-(\d)$/, "e-0$1");
    if (Number.isInteger(value)) return value.toFixed(1);
  }
  if (Array.isArray(value))
    return `[${value.map((item) => canonical(item, path)).join(", ")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}: ${canonical(value[key], `${path}.${key}`)}`,
      )
      .join(", ")}}`;
  return JSON.stringify(value);
}

export async function idempotent(uow, { key, scope, body, work }) {
  if (!key)
    throw bad_request(
      "IDEMPOTENCY_KEY_REQUIRED",
      "Idempotency-Key 헤더가 필요합니다.",
    );
  const hash = uow.tokens.hash_token(canonical(body));
  await uow.idempotency.lock(scope, key);
  const previous = await uow.idempotency.previous(scope, key);
  if (previous) {
    if (previous.request_hash !== hash)
      throw conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "같은 키에 다른 요청 본문을 사용할 수 없습니다.",
      );
    return Result(previous.response_body, {
      status: previous.response_status,
      replayed: true,
    });
  }
  const [status, data] = await work();
  await uow.idempotency.save(scope, key, hash, status, data);
  return Result(data, { status });
}
