import {
  active_area,
  deliveries,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  found,
  isUniqueViolation,
  unauthorized,
} from "../../../shared/domain/errors.mjs";
import {
  is_safe_question,
  search_terms,
} from "../../../shared/domain/text.mjs";
import { supported_language } from "../../festival/api.mjs";
import { classify_issue } from "../../operations/api.mjs";
import { select_course } from "../domain.mjs";

const AREA_VALID_HOURS = 2;

async function owned_conversation(uow, conversation_id, visitor_id) {
  if (!(await uow.visitor.hasOwnedConversation(conversation_id, visitor_id))) {
    found(null, "대화를 찾을 수 없습니다.");
  }
}

function session_area(uow, visitor_id) {
  return uow.visitor.readArea(visitor_id, AREA_VALID_HOURS);
}

export async function end_session({ visitor, uow }) {
  await uow.visitor.endSession(visitor.id);
  return Result(null, { status: 204 });
}

export async function current_area({ visitor, uow }) {
  return Result({
    ...(await session_area(uow, visitor.id)),
    validHours: AREA_VALID_HOURS,
  });
}

export async function set_area({ body, visitor, uow }) {
  if (
    body.area_id &&
    !(await active_area(uow, body.area_id, visitor.festival_id))
  ) {
    throw bad_request("AREA_SCOPE_MISMATCH", "이 축제의 구역이 아닙니다.");
  }
  await uow.visitor.updateArea(
    visitor.id,
    body.area_id,
    body.area_id ? body.source : null,
  );
  return Result({
    ...(await session_area(uow, visitor.id)),
    validHours: AREA_VALID_HOURS,
  });
}

export async function update_preferences({ body, visitor, uow }) {
  const festival = await uow.visitor.findFestivalLanguages(visitor.festival_id);
  const language = supported_language(
    body.language || visitor.language,
    festival.supported_languages,
    festival.default_language,
  );
  const row = await uow.visitor.updatePreferences(
    visitor.id,
    language,
    body.accessibility_preferences,
  );
  return Result(row);
}

export async function visitor_announcements({ visitor, uow }) {
  const area = await session_area(uow, visitor.id);
  const rows = await uow.visitor.listVisitorAnnouncements(
    visitor.festival_id,
    area.area_id ? area.area_id : null,
  );
  await deliveries(
    uow,
    visitor.festival_id,
    "ANNOUNCEMENT",
    rows.map((row) => row.id),
    visitor.id,
  );
  return Result({
    items: rows,
    area,
    channel: {
      type: "WEB_POLL",
      pollSeconds: 30,
      limitation:
        "이 화면을 열어 둔 동안에만 새 공지가 도착합니다. 화면을 닫거나 다른 앱을 쓰는 동안에는 알림이 도달하지 않으므로, 긴급 상황은 현장 방송과 안내 인력 안내를 함께 확인해 주세요.",
    },
  });
}

export async function submit_survey({ survey_id, body, visitor, uow }) {
  const survey = found(
    await uow.visitor.findActiveSurvey(survey_id, visitor.festival_id),
    "참여 가능한 설문을 찾을 수 없습니다.",
  );
  const questions = await uow.visitor.listSurveyQuestions(survey_id);
  const allowed = [...new Set(questions.map((question) => question.id))];
  const submitted = [
    ...new Set(body.answers.map((answer) => answer.question_id)),
  ];
  if (!submitted.every((id) => allowed.includes(id))) {
    throw bad_request(
      "INVALID_QUESTION",
      "설문에 속하지 않은 질문이 포함되어 있습니다.",
    );
  }
  if (
    questions
      .map((question) => question.required && !submitted.includes(question.id))
      .some(Boolean)
  ) {
    throw bad_request("REQUIRED_ANSWER_MISSING", "필수 질문에 답변해 주세요.");
  }
  try {
    const row = await uow.visitor.insertSurveyResponse(
      survey_id,
      survey.prevent_duplicates ? visitor.id : null,
    );
    for (const answer of body.answers) {
      await uow.visitor.insertSurveyAnswer(
        row.id,
        answer.question_id,
        answer.value,
      );
    }
    return Result(row, { status: 201 });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw conflict("DUPLICATE_ACTION", "이미 이 설문에 응답했습니다.");
  }
}

export async function submit_complaint({ body, visitor, uow }) {
  const title = body.category ? `[${body.category}] ${body.title}` : body.title;
  const analysis = classify_issue(`${title} ${body.description}`);
  const priority = analysis.urgent ? "HIGH" : "NORMAL";
  const row = await uow.visitor.insertComplaint(
    visitor.festival_id,
    title,
    body.description,
    priority,
  );
  return Result(row, { status: 201 });
}

export async function create_course_plan({ body, visitor, uow }) {
  const consents = (await uow.visitor.findSessionConsents(visitor.id)).consents;
  const input = consents.location === false ? { ...body, area_id: null } : body;
  const required_accessibility = Object.fromEntries(
    Object.entries(input.accessibility)
      .filter(([, value]) => value === true)
      .map(([key]) => [key, true]),
  );
  const sessions = await uow.visitor.listCourseCandidates(
    visitor.festival_id,
    input.starts_at || new Date(),
    input.excluded_program_ids,
    input.interests,
    input.area_id,
    required_accessibility,
  );
  const selected = found(
    select_course(sessions, input.duration_min, input.starts_at),
    "조건에 맞는 운영 중 프로그램을 찾을 수 없습니다.",
  );
  const plan = await uow.visitor.insertCoursePlan(
    visitor.id,
    input,
    input.duration_min,
  );
  const items = [];
  for (const [index, session] of selected.entries()) {
    const item = await uow.visitor.insertCourseItem(
      plan.id,
      session.id,
      index + 1,
      `${session.category} 관심사와 운영 시간을 반영했습니다.`,
    );
    items.push({ ...item, program: session });
  }
  return Result({ ...plan, items }, { status: 201 });
}

export async function start_conversation({ body, visitor, uow }) {
  if (body.festival_code) {
    const festival = await uow.visitor.findFestivalIdByCode(body.festival_code);
    if (!festival || festival.id !== visitor.festival_id) {
      throw bad_request(
        "FESTIVAL_SESSION_MISMATCH",
        "방문 세션과 축제가 일치하지 않습니다.",
      );
    }
  }
  const row = await uow.visitor.insertConversation(
    visitor.festival_id,
    visitor.id,
    body.language,
  );
  return Result(row, { status: 201 });
}

export async function send_message({ conversation_id, body, visitor, uow }) {
  await owned_conversation(uow, conversation_id, visitor.id);
  if (!is_safe_question(body.message)) {
    const fallback = { type: "HELP_DESK" };
    const row = await uow.visitor.insertBlockedMessage(
      conversation_id,
      body.message,
      "보안 또는 개인정보와 관련된 요청에는 답변할 수 없습니다.",
      fallback,
      body.context,
    );
    return Result({
      messageId: row.id,
      answer: row.answer,
      safetyStatus: "BLOCKED",
      sources: [],
      fallback,
      externalAiUsed: false,
    });
  }
  const patterns = search_terms(body.message).map((term) => `%${term}%`);
  const sources = patterns.length
    ? await uow.visitor.searchApprovedSources(visitor.festival_id, patterns)
    : [];
  let allowed = Boolean(sources.length);
  const excerpts = sources.map(
    (source) =>
      source.body.summary || source.body.description || source.body.title,
  );
  const festival_context = uow.ai.build_festival_context(
    await uow.context.loadFestivalContextRows(visitor.festival_id),
  );
  await uow.commit();
  let generated = await uow.ai.answer_with_festival_context(
    body.message,
    festival_context,
  );
  let freshness_at = festival_context.source_updated_at;
  if (!generated && allowed) {
    generated = await uow.ai.grounded_answer(body.message, sources);
    freshness_at = sources[0].updated_at;
  }
  if (
    !(await uow.visitor.hasActiveVisitorSession(
      visitor.id,
      visitor.festival_id,
    ))
  ) {
    throw unauthorized(
      "TOKEN_EXPIRED",
      "방문 세션이 만료되었거나 유효하지 않습니다.",
    );
  }
  await owned_conversation(uow, conversation_id, visitor.id);
  let answer;
  let fallback;
  if (generated) {
    answer = generated;
    allowed = true;
    fallback = null;
  } else {
    answer = allowed
      ? excerpts.filter(Boolean).join("\n\n")
      : "승인된 축제 정보에서 충분한 근거를 찾지 못했습니다.";
    fallback = allowed
      ? null
      : {
          type: "HELP_DESK",
          message: "현장 안내데스크 또는 공식 연락처를 이용해 주세요.",
        };
    freshness_at = sources.length ? sources[0].updated_at : null;
  }
  const row = await uow.visitor.insertAiMessage({
    conversation_id,
    question: body.message,
    answer,
    safety_status: allowed ? "ALLOWED" : "INSUFFICIENT_GROUNDING",
    freshness_at,
    fallback,
    context: body.context,
  });
  const response_sources = [];
  for (const [index, source] of sources.entries()) {
    const rank = index + 1;
    await uow.visitor.insertAiMessageSource(
      row.id,
      source.content_version_id,
      rank,
    );
    response_sources.push({
      contentVersionId: source.content_version_id,
      title: source.body.title || source.slug,
      resourceType: source.content_type,
      resourceUrl:
        source.resource_type === "PROGRAM"
          ? `/public/festivals/${source.festival_code}/programs/${source.slug}`
          : `/public/festivals/${source.festival_code}`,
      rank,
    });
  }
  return Result({
    messageId: row.id,
    answer: row.answer,
    safetyStatus: row.safety_status,
    freshnessAt: row.freshness_at,
    sources: response_sources,
    fallback,
    externalAiUsed: generated !== null,
  });
}

export async function message_history({ conversation_id, visitor, uow }) {
  await owned_conversation(uow, conversation_id, visitor.id);
  return Result(await uow.visitor.listConversationMessages(conversation_id));
}

export async function report_message({ message_id, body, visitor, uow }) {
  found(
    await uow.visitor.findOwnedMessage(message_id, visitor.id),
    "메시지를 찾을 수 없습니다.",
  );
  const row = await uow.visitor.insertMessageReport(
    message_id,
    visitor.id,
    body.reason,
    body.detail,
  );
  return Result(row, { status: 201 });
}
