import { rawMaps } from "../../application/results.mjs";
import { camel } from "../../application/schemas.mjs";

export function client_ip(request) {
  const trust =
    (process.env.TRUST_PROXY_HEADERS || String(Boolean(process.env.VERCEL))) ===
    "true";
  return (
    (trust
      ? request.headers.get("x-forwarded-for")?.split(",")[0].trim()
      : request.headers.get("x-fest-peer")) || "unknown"
  );
}

export function action_context(request) {
  return {
    request_id: request.state.request_id,
    client_ip: client_ip(request),
    user_agent: request.headers.get("User-Agent") || "",
    accept_language: request.headers.get("Accept-Language") || "",
  };
}

function camelize(value) {
  if (Array.isArray(value)) return value.map(camelize);
  if (
    !value ||
    typeof value !== "object" ||
    value instanceof Date ||
    rawMaps.has(value)
  )
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(key) ? camel(key) : key,
      camelize(item),
    ]),
  );
}

export const meta = (request) => ({
  requestId: request.state.request_id,
  serverTime: new Date().toISOString(),
});

export const success = (request, data, page) => ({
  data: camelize(data),
  page: camelize(page),
  meta: meta(request),
});

export function cache_public(response, seconds = 30) {
  response.headers.set(
    "Cache-Control",
    `public, max-age=${seconds}, stale-while-revalidate=${seconds}`,
  );
}

export function render(result, request, response) {
  if (!result) return null;
  if (result.status != null) response.status = result.status;
  if (result.cacheSeconds != null) cache_public(response, result.cacheSeconds);
  if (result.replayed) response.headers.set("Idempotency-Replayed", "true");
  if (response.status === 204) return null;
  return success(request, result.data, result.page);
}

export const adapt = (fn) => async (input) =>
  render(
    await fn({
      ...input,
      context: input.request ? action_context(input.request) : undefined,
    }),
    input.request,
    input.response,
  );
