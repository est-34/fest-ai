import { bad_request } from "../domain/errors.mjs";

export function cursor_params(cursor, limit) {
  if (!cursor) return { after_at: null, after_id: null, limit: limit + 1 };
  const [at, id, extra] = Buffer.from(cursor, "base64url")
    .toString()
    .split("|");
  if (
    extra !== undefined ||
    !Number.isFinite(Date.parse(at)) ||
    !/^([0-9a-f]{8}-)([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
  )
    throw bad_request("INVALID_CURSOR", "커서 값을 확인해 주세요.");
  return { after_at: at, after_id: id, limit: limit + 1 };
}

export function paged(rows, limit, column = "created_at") {
  const hasNext = rows.length > limit;
  const last = rows[limit - 1];
  const nextCursor = hasNext
    ? Buffer.from(`${last[column].timestamp}|${last.id}`).toString("base64url")
    : null;
  return [rows.slice(0, limit), { nextCursor, hasNext, limit }];
}
