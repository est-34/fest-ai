import {
  archive,
  created,
  logged,
  patch_row,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  forbidden,
  found,
} from "../../../shared/domain/errors.mjs";

export async function list_festivals({ user, uow }) {
  return Result(
    await uow.admin_core.listFestivals(
      user.organization_id,
      user.role === "SUPER_ADMIN",
      user.festival_scope,
    ),
  );
}

export async function create_festival({ body, context, user, uow }) {
  if (user.role !== "SUPER_ADMIN" && !user.festival_scope.includes("*")) {
    throw forbidden("FESTIVAL_SCOPE_DENIED", "새 축제를 만들 권한이 없습니다.");
  }
  const row = await uow.admin_core.insertFestival([
    user.organization_id,
    body.code,
    body.name,
    body.description,
    body.timezone,
    body.starts_at,
    body.ends_at,
    body.default_language,
    body.supported_languages,
  ]);
  await created(uow, context, user, row.id, "FESTIVAL", row);
  return Result(row, { status: 201 });
}

export async function get_festival({ festival_id, uow }) {
  return Result(await uow.admin_core.findFestivalById(festival_id));
}

export async function update_festival({
  festival_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "festivals",
      festival_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function list_areas({ festival_id, uow }) {
  return Result(await uow.admin_core.listAreas(festival_id));
}

export async function create_area({ festival_id, body, context, user, uow }) {
  const row = await uow.admin_core.insertArea(festival_id, body);
  await created(uow, context, user, festival_id, "FESTIVAL_AREAS", row);
  return Result(row, { status: 201 });
}

export async function get_area({ festival_id, area_id, uow }) {
  return Result(found(await uow.admin_core.findArea(area_id, festival_id)));
}

export async function update_area({
  festival_id,
  area_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "festival_areas",
      area_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function archive_area({
  festival_id,
  area_id,
  context,
  user,
  uow,
  if_match,
}) {
  return await archive(
    uow,
    context,
    user,
    "festival_areas",
    area_id,
    festival_id,
    if_match,
  );
}

export async function list_facilities({ festival_id, uow }) {
  return Result(await uow.admin_core.listFacilities(festival_id));
}

export async function create_facility({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_core.insertFacility(festival_id, body);
  if (!row) {
    throw bad_request(
      "AREA_SCOPE_MISMATCH",
      "구역이 같은 축제에 속하지 않습니다.",
    );
  }
  await created(uow, context, user, festival_id, "FACILITIES", row);
  return Result(row, { status: 201 });
}

export async function get_facility({ festival_id, facility_id, uow }) {
  return Result(
    found(await uow.admin_core.findFacility(facility_id, festival_id)),
  );
}

export async function update_facility({
  festival_id,
  facility_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "facilities",
      facility_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function archive_facility({
  festival_id,
  facility_id,
  context,
  user,
  uow,
  if_match,
}) {
  return await archive(
    uow,
    context,
    user,
    "facilities",
    facility_id,
    festival_id,
    if_match,
  );
}

export async function list_programs({ festival_id, uow }) {
  return Result(await uow.admin_core.listPrograms(festival_id));
}

export async function create_program({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_core.insertProgram(festival_id, body);
  await created(uow, context, user, festival_id, "PROGRAMS", row);
  return Result(row, { status: 201 });
}

export async function get_program({ festival_id, program_id, uow }) {
  return Result(
    found(await uow.admin_core.findProgram(program_id, festival_id)),
  );
}

export async function update_program({
  festival_id,
  program_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "programs",
      program_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function archive_program({
  festival_id,
  program_id,
  context,
  user,
  uow,
  if_match,
}) {
  return await archive(
    uow,
    context,
    user,
    "programs",
    program_id,
    festival_id,
    if_match,
  );
}

export async function list_sessions({ festival_id, program_id, uow }) {
  return Result(await uow.admin_core.listSessions(festival_id, program_id));
}

export async function create_session({
  festival_id,
  program_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_core.insertSession(festival_id, program_id, body);
  if (!row) {
    throw bad_request(
      "FESTIVAL_SCOPE_MISMATCH",
      "프로그램과 구역의 축제 범위를 확인해 주세요.",
    );
  }
  await created(uow, context, user, festival_id, "PROGRAM_SESSIONS", row);
  return Result(row, { status: 201 });
}

export async function update_session({
  festival_id,
  session_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "program_sessions",
      session_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function cancel_session({
  festival_id,
  session_id,
  context,
  user,
  uow,
  if_match,
}) {
  return await archive(
    uow,
    context,
    user,
    "program_sessions",
    session_id,
    festival_id,
    if_match,
    "CANCELLED",
  );
}

export async function clone_festival({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  if (user.role !== "SUPER_ADMIN" && !user.festival_scope.includes("*")) {
    throw forbidden(
      "FESTIVAL_SCOPE_DENIED",
      "복제 축제를 만들 권한이 없습니다.",
    );
  }
  const source = await uow.admin_core.findFestivalById(festival_id);
  const row = await uow.admin_core.insertFestival([
    user.organization_id,
    body.code,
    body.name,
    source.description,
    source.timezone,
    body.starts_at,
    body.ends_at,
    source.default_language,
    source.supported_languages,
  ]);
  const shift = `${Date.parse(body.starts_at) - source.starts_at.getTime()} milliseconds`;
  const copied = await uow.admin_core.cloneFestivalChildren(
    festival_id,
    row.id,
    shift,
  );
  await logged(uow, context, user, row.id, "CLONE", "FESTIVAL", row.id, {
    after_data: { sourceFestivalId: festival_id, copied },
  });
  return Result({ ...row, copied }, { status: 201 });
}
