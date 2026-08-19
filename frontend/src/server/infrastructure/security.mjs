import { forbidden, unauthorized } from "../shared/domain/errors.mjs";
import { one } from "./db.mjs";
import { hash_token, verify } from "./tokens.mjs";

export const device_key = (agent, ip, secret) =>
  hash_token([secret, agent, ip].join("|")).slice(0, 32);

const roles = {
  SuperAdmin: ["SUPER_ADMIN"],
  Manager: ["SUPER_ADMIN", "FESTIVAL_MANAGER"],
  Operator: ["SUPER_ADMIN", "FESTIVAL_MANAGER", "FIELD_OPERATOR"],
  Reviewer: ["SUPER_ADMIN", "REVIEWER"],
  ManagerOrReviewer: ["SUPER_ADMIN", "FESTIVAL_MANAGER", "REVIEWER"],
  Merchant: ["MERCHANT"],
};

export async function authorize(connection, request, route, params) {
  if (!route.auth && !route.scoped) return {};
  const token = /^Bearer (\S+)$/i.exec(
    request.headers.get("authorization"),
  )?.[1];
  if (!token) throw unauthorized();
  if (route.auth === "Visitor") {
    if (!token.startsWith("vs_")) throw unauthorized();
    const visitor = await one(
      connection,
      `SELECT id,festival_id,language,accessibility_preferences FROM visitor_sessions
 WHERE anonymous_token_hash=%s AND ended_at IS NULL AND expires_at>now()`,
      [hash_token(token)],
    );
    if (!visitor)
      throw unauthorized(
        "TOKEN_EXPIRED",
        "방문 세션이 만료되었거나 유효하지 않습니다.",
      );
    return { visitor };
  }
  const payload = await verify(token);
  const user = await one(
    connection,
    `SELECT u.id,u.email,u.name,m.id AS membership_id,m.organization_id,m.role,m.festival_scope
 FROM users u JOIN memberships m ON m.user_id=u.id
 WHERE u.id=%s AND m.id=%s AND u.status='ACTIVE' AND m.status='ACTIVE'`,
    [payload.sub, payload.membershipId],
  );
  if (!user) throw unauthorized();
  if (
    route.auth &&
    route.auth !== "User" &&
    !roles[route.auth]?.includes(user.role)
  )
    throw forbidden();
  if (route.scoped) {
    const id = params.festival_id;
    const scope = user.festival_scope ?? [];
    if (
      !(
        user.role === "SUPER_ADMIN" ||
        scope.includes("*") ||
        scope.includes(id)
      ) ||
      !(await one(
        connection,
        "SELECT 1 FROM festivals WHERE id=%s AND organization_id=%s",
        [id, user.organization_id],
      ))
    )
      throw forbidden("FESTIVAL_SCOPE_DENIED", "축제 접근 범위가 아닙니다.");
  }
  return { user };
}
