import { AppError, bad_request, conflict, found } from "../domain/errors.mjs";
import { Result } from "./results.mjs";

export const changes = (body, exclude) =>
  Object.fromEntries(
    Object.entries(body).filter(
      ([key, value]) => value !== null && !exclude.includes(key),
    ),
  );

export function logged(
  uow,
  context,
  user,
  festival_id,
  action,
  resource_type,
  resource_id,
  data = {},
) {
  return uow.audit.record({
    festival_id,
    actor_id: user.id,
    action,
    resource_type,
    resource_id,
    request_id: context.request_id,
    ...data,
  });
}

export function created(
  uow,
  context,
  user,
  festival_id,
  resource_type,
  row,
  after_data = row,
) {
  return logged(
    uow,
    context,
    user,
    festival_id,
    "CREATE",
    resource_type,
    row.id,
    { after_data },
  );
}

export async function patch_row(
  uow,
  context,
  user,
  table,
  id,
  festival_id,
  body,
  if_match,
  { required_status = "", conflict_message = "" } = {},
) {
  const values = changes(body, ["version"]);
  if (
    !Object.keys(values).length ||
    !Object.keys(values).every((key) => /^[a-z_]+$/.test(key))
  )
    throw bad_request("VALIDATION_ERROR", "변경할 값을 확인해 주세요.");
  const version = body.version ?? if_match?.match(/\d+/)?.[0];
  if (version == null)
    throw bad_request(
      "VERSION_REQUIRED",
      "If-Match 헤더 또는 version 값이 필요합니다.",
    );
  const before = found(await uow.common.findRow(table, id, festival_id));
  const row = await uow.common.updateRow(
    table,
    id,
    festival_id,
    values,
    version,
    required_status,
  );
  if (!row)
    throw conflict(
      "RESOURCE_VERSION_CONFLICT",
      conflict_message ||
        "다른 사용자가 먼저 수정했습니다. 최신 값을 다시 조회해 주세요.",
    );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UPDATE",
    table.toUpperCase(),
    id,
    { before_data: before, after_data: row },
  );
  return row;
}

export async function archive(
  uow,
  context,
  user,
  table,
  id,
  festival_id,
  if_match,
  status = "ARCHIVED",
) {
  await patch_row(
    uow,
    context,
    user,
    table,
    id,
    festival_id,
    { status },
    if_match,
  );
  return Result(null, { status: 204 });
}

export const in_festival = (uow, table, id, festival_id) =>
  uow.common.inFestival(table, id, festival_id);

export async function scoped(
  uow,
  table,
  id,
  festival_id,
  message = "리소스를 찾을 수 없습니다.",
) {
  if (!(await in_festival(uow, table, id, festival_id)))
    throw new AppError(404, "RESOURCE_NOT_FOUND", message);
}

export const active_area = (uow, area_id, festival_id) =>
  uow.common.activeArea(area_id, festival_id);

export const deliveries = (uow, festival_id, type, ids, session_id) =>
  uow.notifications.recordDeliveries(festival_id, type, ids, session_id);
