import { z } from "zod";
import { routes, UnitOfWork } from "./bootstrap.mjs";
import { settings } from "./infrastructure/config.mjs";
import { DatabaseSession, pool } from "./infrastructure/db.mjs";
import { authorize } from "./infrastructure/security.mjs";
import { hash_token } from "./infrastructure/tokens.mjs";
import { client_ip, meta, success } from "./shared/adapters/http/http.mjs";
import {
  AppError,
  bad_request,
  conflict,
  unprocessable,
} from "./shared/domain/errors.mjs";

/** @type {Array<{path:string, method:string, status?:number,
 * query?:z.ZodObject, body?:z.ZodType, auth?:string, scoped?:boolean,
 * handle:(context:any)=>Promise<unknown>}>} */
const endpoints = [...routes];
for (const path of ["/health/live", "/health/ready"])
  endpoints.push({
    method: "GET",
    path,
    async handle({ request, uow }) {
      if (path === "/health/ready") {
        void settings.jwt_secret;
        await uow.session.execute("SELECT 1");
      }
      return success(request, { status: "UP" });
    },
  });

async function checkLimit(request, { path, method }) {
  const limit = path.includes("/visitor/ai/")
    ? 20
    : path === "/visitor/complaints" || path === "/auth/login"
      ? 10
      : path.startsWith("/admin/") && method !== "GET"
        ? 60
        : path.startsWith("/public/")
          ? 120
          : 0;
  if (!limit) return;
  const result = await pool.query(
    `INSERT INTO request_limits(client_key,route_key,window_id) VALUES($1,$2,$3)
 ON CONFLICT(client_key,route_key,window_id) DO UPDATE SET hits=least(request_limits.hits+1,$4) RETURNING hits`,
    [
      hash_token(client_ip(request)),
      path.split("/").slice(0, 4).join("/"),
      Math.floor(Date.now() / 60000),
      limit + 1,
    ],
  );
  if (result.rows[0].hits > limit)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "호출 한도를 초과했습니다.",
      [],
      true,
    );
}

function apiError(error) {
  if (error instanceof AppError) return error;
  if (error instanceof URIError)
    return bad_request("VALIDATION_ERROR", "경로를 확인해 주세요.");
  if (error instanceof z.ZodError)
    return new AppError(
      400,
      "VALIDATION_ERROR",
      "요청 값을 확인해 주세요.",
      error.issues.map((issue) => ({
        field: issue.path.join("."),
        reason: issue.message,
      })),
    );
  if (error.code === "23505")
    return conflict("DUPLICATE_ACTION", "이미 존재하는 값입니다.");
  if (error.code === "23503")
    return unprocessable(
      "REFERENCE_CONSTRAINT",
      "연결된 리소스를 확인해 주세요.",
    );
  if (error.code?.startsWith("22"))
    return bad_request("VALIDATION_ERROR", "요청 값의 형식을 확인해 주세요.");
  console.error(
    "FESTAI API",
    error.code ?? error.name,
    error.stack?.split("\n").slice(1, 4),
  );
  return new AppError(500, "INTERNAL_ERROR", "요청을 처리할 수 없습니다.");
}

const invalidJson = Symbol("invalid JSON");

function compileRoute(route) {
  const segments = route.path.split("/");
  let staticCount = 0;
  const source = segments
    .map((segment) => {
      const match = /^\{(\w+)\}$/.exec(segment);
      if (match) return `(?<${match[1]}>[^/]+)`;
      if (segment) staticCount += 1;
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return {
    route,
    pattern: new RegExp(`^${source}$`),
    staticCount,
    segmentCount: segments.length,
  };
}

// 정적 경로가 파라미터 경로보다 먼저 매칭되도록 정렬한다.
const compiledRoutes = endpoints
  .map(compileRoute)
  .sort(
    (a, b) => b.staticCount - a.staticCount || b.segmentCount - a.segmentCount,
  );

export async function dispatch(input) {
  const id = input.headers.get("x-request-id") || `req_${crypto.randomUUID()}`;
  const request = { headers: input.headers, state: { request_id: id } };
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Request-Id": id,
  });
  const uow = new UnitOfWork(new DatabaseSession());
  try {
    const url = new URL(input.url);
    const prefix = url.pathname.match(/^\/api\/(?:backend|v1)(?=\/)/)?.[0];
    const pathname = url.pathname.slice(prefix?.length ?? 0).replace(/\/$/, "");
    const matches = [];
    for (const entry of compiledRoutes) {
      const matched = entry.pattern.exec(pathname);
      if (matched) matches.push({ entry, matched });
    }
    if (!matches.length)
      throw new AppError(
        404,
        "RESOURCE_NOT_FOUND",
        "리소스를 찾을 수 없습니다.",
      );
    const selected = matches.find(
      ({ entry }) => entry.route.method === input.method,
    );
    if (!selected) {
      headers.set(
        "Allow",
        [...new Set(matches.map(({ entry }) => entry.route.method))].join(", "),
      );
      throw new AppError(
        405,
        "METHOD_NOT_ALLOWED",
        "허용되지 않는 메서드입니다.",
      );
    }
    const {
      entry: { route },
      matched,
    } = selected;
    await checkLimit(request, route);
    decodeURI(url.pathname);
    const params = Object.fromEntries(
      Object.entries(matched.groups ?? {}).map(([key, value]) => [
        key,
        decodeURIComponent(value),
      ]),
    );
    if (params.kind) z.enum(["plogging", "rentals"]).parse(params.kind);
    const query = route.query?.parse(Object.fromEntries(url.searchParams));
    let body;
    if (route.body) {
      if (
        !request.headers
          .get("content-type")
          ?.split(";")[0]
          .trim()
          .toLowerCase()
          .endsWith("json")
      )
        throw bad_request("VALIDATION_ERROR", "JSON 요청이 필요합니다.");
      const raw = await input.json().catch(() => invalidJson);
      if (raw === invalidJson)
        throw bad_request("VALIDATION_ERROR", "JSON 형식을 확인해 주세요.");
      body = route.body.parse(raw);
    }
    const identity = await authorize(uow.session, request, route, params);
    const response = { headers, status: route.status ?? 200 };
    const data = await route.handle({
      ...params,
      ...query,
      ...identity,
      body,
      request,
      uow,
      response,
      if_match: request.headers.get("if-match"),
      idempotency_key: request.headers.get("idempotency-key"),
    });
    if (response.status >= 200 && response.status < 300) await uow.commit();
    else headers.set("Cache-Control", "no-store");
    if (response.status === 401) headers.set("WWW-Authenticate", "Bearer");
    return response.status === 204
      ? new Response(null, { status: 204, headers })
      : Response.json(data, { status: response.status, headers });
  } catch (error) {
    const { status, code, message, details, retryable } = apiError(error);
    headers.set("Cache-Control", "no-store");
    if (status === 401) headers.set("WWW-Authenticate", "Bearer");
    return Response.json(
      { error: { code, message, details, retryable }, meta: meta(request) },
      { headers, status },
    );
  } finally {
    await uow.close();
  }
}
