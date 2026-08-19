import { active_area } from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import { found } from "../../../shared/domain/errors.mjs";
import { record_identity } from "../../privacy/api.mjs";
import { supported_language } from "../domain.mjs";

const PUBLIC_PROGRAM_LIMIT = 200;

export async function published_festival(uow, code) {
  return found(
    await uow.public.findPublishedFestival(code),
    "게시된 축제를 찾을 수 없습니다.",
  );
}

function visitor_language(festival, requested, context) {
  const header = (context.accept_language || "")
    .split(",", 1)[0]
    .split(";", 1)[0]
    .trim();
  return supported_language(
    requested || header || null,
    festival.supported_languages,
    festival.default_language,
  );
}

export async function festival_home({ festival_code, uow }) {
  const result = await published_festival(uow, festival_code);
  return Result(result, { cacheSeconds: 120 });
}

export async function programs({
  festival_code,
  context,
  uow,
  date: selected_date,
  areaId: area_id,
  category,
  status,
  language,
}) {
  const festival = await published_festival(uow, festival_code);
  const resolvedLanguage = visitor_language(festival, language, context);
  let rows = await uow.public.listPublicPrograms(
    festival.id,
    resolvedLanguage,
    festival.default_language,
    PUBLIC_PROGRAM_LIMIT + 1,
    category,
    area_id,
    status,
    selected_date,
  );
  const has_next = rows.length > PUBLIC_PROGRAM_LIMIT;
  rows = rows.slice(0, PUBLIC_PROGRAM_LIMIT);
  return Result(rows, {
    cacheSeconds: 60,
    page: { nextCursor: null, hasNext: has_next, limit: PUBLIC_PROGRAM_LIMIT },
  });
}

export async function program_detail({
  festival_code,
  program_slug,
  context,
  uow,
  language,
}) {
  const festival = await published_festival(uow, festival_code);
  const resolvedLanguage = visitor_language(festival, language, context);
  const row = found(
    await uow.public.findPublicProgramDetail(
      festival.id,
      program_slug,
      resolvedLanguage,
      festival.default_language,
    ),
    "게시된 프로그램을 찾을 수 없습니다.",
  );
  return Result(row, { cacheSeconds: 60 });
}

export async function areas({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.public.listActiveAreas(festival.id);
  return Result(rows, { cacheSeconds: 60 });
}

export async function facilities({ festival_code, type, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.public.listActiveFacilities(festival.id, type);
  return Result(rows, { cacheSeconds: 60 });
}

export async function crowd({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const zones = await uow.public.listLatestCrowdZones(festival.id);
  const crowded = zones
    .map((zone) => ["BUSY", "FULL"].includes(zone.crowd_level) && !zone.stale)
    .some(Boolean);
  const alternatives = crowded
    ? await uow.public.listCrowdAlternativePrograms(festival.id)
    : [];
  for (const zone of zones) {
    zone.alternative_programs = ["BUSY", "FULL"].includes(zone.crowd_level)
      ? alternatives
      : [];
  }
  return Result(
    {
      updatedAt: zones
        .map((zone) => zone.captured_at)
        .reduce((latest, date) => Math.max(date, latest), null),
      stale: zones.length
        ? !zones.map((zone) => !zone.stale).some(Boolean)
        : true,
      zones,
      sources: ["crowd_snapshots", "program_sessions"],
    },
    { cacheSeconds: 15 },
  );
}

export async function festival_map({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const areas_data = await uow.public.listMapAreas(festival.id);
  const facilities_data = await uow.public.listMapFacilities(festival.id);
  const programs_data = await uow.public.listMapPrograms(festival.id);
  return Result(
    {
      festivalTimezone: festival.timezone,
      areas: areas_data,
      facilities: facilities_data,
      programs: programs_data,
    },
    { cacheSeconds: 60 },
  );
}

export async function announcements({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.public.listPublicAnnouncements(festival.id);
  return Result(rows, { cacheSeconds: 15 });
}

export async function announcement({ festival_code, announcement_id, uow }) {
  const festival = await published_festival(uow, festival_code);
  const row = found(
    await uow.public.findPublicAnnouncement(announcement_id, festival.id),
    "노출 중인 공지를 찾을 수 없습니다.",
  );
  return Result(row, { cacheSeconds: 15 });
}

export async function create_visitor_session({
  festival_code,
  body,
  context,
  uow,
}) {
  const festival = await published_festival(uow, festival_code);
  const token = uow.tokens.random_token("vs");
  const expires_at = new Date(
    Date.now() + uow.policy.visitor_session_hours * 3600000,
  );
  const language = visitor_language(festival, body.language, context);
  const area_id =
    body.area_id && (await active_area(uow, body.area_id, festival.id))
      ? body.area_id
      : null;
  const row = await uow.public.insertVisitorSession({
    festival_id: festival.id,
    token_hash: uow.tokens.hash_token(token),
    language,
    accessibility_preferences: body.accessibility_preferences,
    consents: body.consents,
    expires_at,
    area_id,
    area_source: area_id ? "QR" : null,
  });
  const identity = await record_identity(uow, festival.id, row.id, context);
  return Result(
    {
      id: row.id,
      sessionToken: token,
      expiresAt: expires_at,
      language,
      accessibilityPreferences: body.accessibility_preferences,
      areaId: area_id,
      identity,
      festival: {
        code: festival.code,
        timezone: festival.timezone,
        supportedLanguages: festival.supported_languages,
      },
    },
    { status: 201 },
  );
}

export async function surveys({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.public.listPublicSurveys(festival.id);
  return Result(rows, { cacheSeconds: 30 });
}
