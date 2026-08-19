import {
  created,
  in_festival,
  logged,
  patch_row,
  scoped,
} from "../../../shared/application/common.mjs";
import {
  cursor_params,
  paged,
} from "../../../shared/application/pagination.mjs";
import { Raw, Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  found,
} from "../../../shared/domain/errors.mjs";
import { classify_issue, validate_ticket_transition } from "../domain.mjs";

async function publish_announcement_row(
  uow,
  context,
  user,
  festival_id,
  announcement_id,
  content_version_id,
  body,
  only_draft,
) {
  const status =
    Date.parse(body.starts_at) > Date.now() ? "SCHEDULED" : "ACTIVE";
  const row = await uow.admin_ops.publishAnnouncementRow(
    festival_id,
    announcement_id,
    content_version_id,
    body,
    status,
    only_draft,
  );
  if (row) {
    const action =
      body.severity === "EMERGENCY" ? "PUBLISH_EMERGENCY" : "PUBLISH";
    await logged(
      uow,
      context,
      user,
      festival_id,
      action,
      "ANNOUNCEMENT",
      announcement_id,
      { after_data: row },
    );
  }
  return row;
}

async function visible_ticket(uow, ticket_id, festival_id, user) {
  return found(
    await uow.admin_ops.findVisibleTicket(
      ticket_id,
      festival_id,
      user.role,
      user.id,
    ),
  );
}

export async function announcements({ festival_id, uow }) {
  return Result(await uow.admin_ops.listAnnouncements(festival_id));
}

export async function create_announcement({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_ops.insertAnnouncement(
    festival_id,
    body.title,
    user.id,
  );
  await created(uow, context, user, festival_id, "ANNOUNCEMENT", row);
  return Result(row, { status: 201 });
}

export async function create_and_publish_announcement({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const announcement = await uow.admin_ops.insertAnnouncement(
    festival_id,
    body.title,
    user.id,
  );
  const version = await uow.admin_ops.createApprovedAnnouncementContent(
    festival_id,
    announcement.id,
    user.id,
    body.title,
    body.body,
  );
  const row = await publish_announcement_row(
    uow,
    context,
    user,
    festival_id,
    announcement.id,
    version.id,
    body,
    false,
  );
  return Result(row, { status: 201 });
}

export async function announcement({ festival_id, announcement_id, uow }) {
  return Result(
    found(await uow.admin_ops.findAnnouncement(announcement_id, festival_id)),
  );
}

export async function update_announcement({
  festival_id,
  announcement_id,
  body,
  context,
  user,
  uow,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "announcements",
      announcement_id,
      festival_id,
      body,
      null,
      {
        required_status: "DRAFT",
        conflict_message: "초안 상태와 버전을 확인해 주세요.",
      },
    ),
  );
}

export async function publish_announcement({
  festival_id,
  announcement_id,
  body,
  context,
  user,
  uow,
}) {
  if (
    !(await uow.admin_ops.hasApprovedContentVersion(
      body.content_version_id,
      festival_id,
    ))
  ) {
    throw bad_request(
      "CONTENT_NOT_APPROVED",
      "승인된 공지 콘텐츠만 게시할 수 있습니다.",
    );
  }
  const row = await publish_announcement_row(
    uow,
    context,
    user,
    festival_id,
    announcement_id,
    body.content_version_id,
    body,
    true,
  );
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "초안 공지만 게시할 수 있습니다.",
    );
  }
  return Result(row);
}

export async function close_announcement({
  festival_id,
  announcement_id,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_ops.closeAnnouncement(
    announcement_id,
    festival_id,
  );
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "게시 중인 공지만 종료할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "CLOSE",
    "ANNOUNCEMENT",
    announcement_id,
    { after_data: row },
  );
  return Result(row);
}

export async function tickets({
  festival_id,
  user,
  uow,
  status,
  limit,
  cursor,
}) {
  const results = await uow.admin_ops.listVisibleTickets({
    festival_id,
    role: user.role,
    user_id: user.id,
    status,
    ...cursor_params(cursor, limit),
  });
  const [rows, page] = paged(results, limit);
  const priority_rank = { EMERGENCY: 1, HIGH: 2, NORMAL: 3 };
  rows.sort(
    (a, b) =>
      (priority_rank[a.priority] ?? 4) - (priority_rank[b.priority] ?? 4) ||
      a.created_at - b.created_at,
  );
  return Result(rows, { page });
}

export async function create_ticket({ festival_id, body, context, user, uow }) {
  const row = await uow.admin_ops.insertTicket(festival_id, body, user.id);
  await uow.admin_ops.insertTicketEvent(
    row.id,
    user.id,
    null,
    "OPEN",
    "티켓 생성",
  );
  await created(uow, context, user, festival_id, "OPS_TICKET", row);
  return Result(row, { status: 201 });
}

export async function ticket({ festival_id, ticket_id, user, uow }) {
  return Result(await visible_ticket(uow, ticket_id, festival_id, user));
}

export async function patch_ticket({
  festival_id,
  ticket_id,
  body,
  context,
  user,
  uow,
}) {
  await visible_ticket(uow, ticket_id, festival_id, user);
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "ops_tickets",
      ticket_id,
      festival_id,
      body,
      null,
      { conflict_message: "최신 티켓을 다시 조회해 주세요." },
    ),
  );
}

export async function transition_ticket({
  festival_id,
  ticket_id,
  body,
  context,
  user,
  uow,
}) {
  const existing = await visible_ticket(uow, ticket_id, festival_id, user);
  validate_ticket_transition(existing.status, body.to_status, body.note);
  if (body.to_status === "ASSIGNED" && !existing.assignee_id) {
    throw bad_request("ASSIGNEE_REQUIRED", "담당자를 먼저 지정해 주세요.");
  }
  const row = await uow.admin_ops.transitionTicket(ticket_id, body.to_status);
  await uow.admin_ops.insertTicketEvent(
    ticket_id,
    user.id,
    existing.status,
    body.to_status,
    body.note,
    body.attachments,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "TRANSITION",
    "OPS_TICKET",
    ticket_id,
    {
      before_data: { status: existing.status },
      after_data: { status: body.to_status },
    },
  );
  return Result(row);
}

export async function ticket_events({ festival_id, ticket_id, user, uow }) {
  await visible_ticket(uow, ticket_id, festival_id, user);
  return Result(await uow.admin_ops.listTicketEvents(ticket_id));
}

export async function issue_analysis({ festival_id, uow }) {
  const rows = await uow.admin_ops.listIssueAnalysis(festival_id);
  for (const row of rows) {
    const inferred = classify_issue(
      `${row.title} ${row.description}`,
      row.priority,
    );
    const { topic, sentiment, urgent, note } = row;
    delete row.topic;
    delete row.sentiment;
    delete row.urgent;
    delete row.note;
    row.analysis = {
      topic: topic || inferred.topic,
      sentiment: sentiment || inferred.sentiment,
      urgent: urgent === null ? inferred.urgent : urgent,
      humanReviewed: row.updated_at !== null,
      note,
    };
  }
  return Result(rows);
}

export async function override_issue_analysis({
  festival_id,
  ticket_id,
  body,
  context,
  user,
  uow,
}) {
  await scoped(uow, "ops_tickets", ticket_id, festival_id);
  const row = await uow.admin_ops.upsertIssueAnalysis(ticket_id, body, user.id);
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UPDATE",
    "ISSUE_ANALYSIS",
    ticket_id,
    { after_data: row },
  );
  return Result(row);
}

export async function surveys({ festival_id, uow }) {
  return Result(await uow.admin_ops.listSurveys(festival_id));
}

export async function create_survey({ festival_id, body, context, user, uow }) {
  const row = await uow.admin_ops.insertSurvey(festival_id, body);
  for (const [index, question] of body.questions.entries()) {
    await uow.admin_ops.insertSurveyQuestion(row.id, question, index + 1);
  }
  await created(uow, context, user, festival_id, "SURVEY", row);
  return Result(row, { status: 201 });
}

export async function update_survey({
  festival_id,
  survey_id,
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
      "surveys",
      survey_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function survey_summary({ festival_id, survey_id, uow }) {
  const survey = found(await uow.admin_ops.findSurvey(survey_id, festival_id));
  const response_count = await uow.admin_ops.countSurveyResponses(survey_id);
  const questions = await uow.admin_ops.listSurveyQuestions(survey_id);
  const answers = await uow.admin_ops.listSurveyAnswers(survey_id);
  const answers_by_question = {};
  for (const answer of answers) {
    answers_by_question[answer.question_id] ??= [];
    answers_by_question[answer.question_id].push(answer.value);
  }
  function summarize(question) {
    const values = answers_by_question[question.id] ?? [];
    /** @type {number | null} */
    let average_rating = null;
    if (question.question_type === "RATING") {
      const numeric = values
        .filter((value) => typeof value === "number")
        .map((value) => Number(value));
      average_rating = numeric.length
        ? Number(
            (
              numeric.reduce((total, value) => total + Number(value), 0) /
              numeric.length
            ).toFixed(2),
          )
        : null;
    }
    const option_counts = Raw();
    if (["SINGLE_CHOICE", "MULTIPLE_CHOICE"].includes(question.question_type)) {
      for (const value of values) {
        for (const option of Array.isArray(value) ? value : [value]) {
          if (typeof option === "string") {
            option_counts[option] = (option_counts[option] ?? 0) + 1;
          }
        }
      }
    }
    return {
      question_id: question.id,
      prompt: question.prompt,
      question_type: question.question_type,
      response_count: values.length,
      average_rating,
      option_counts,
    };
  }
  return Result({
    survey_id,
    title: survey.title,
    response_count,
    anonymous: true,
    duplicate_prevention: survey.prevent_duplicates,
    questions: questions.map(summarize),
  });
}

export async function staff_assignments({ festival_id, uow }) {
  return Result(await uow.admin_ops.listStaffAssignments(festival_id));
}

export async function create_staff_assignment({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  if (
    !(await uow.admin_ops.isStaffAndAreaInFestival(
      body.membership_id,
      body.area_id,
      festival_id,
    ))
  ) {
    throw bad_request(
      "FESTIVAL_SCOPE_MISMATCH",
      "인력과 구역의 축제 범위를 확인해 주세요.",
    );
  }
  if (
    await uow.admin_ops.hasOverlappingStaffAssignment(
      body.membership_id,
      body.starts_at,
      body.ends_at,
    )
  ) {
    throw conflict("SCHEDULE_CONFLICT", "해당 인력의 근무 시간이 겹칩니다.");
  }
  const row = await uow.admin_ops.insertStaffAssignment(
    festival_id,
    body,
    user.id,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "ASSIGN",
    "STAFF_ASSIGNMENT",
    row.id,
    { after_data: row },
  );
  return Result(row, { status: 201 });
}

export async function acknowledge_assignment({
  festival_id,
  assignment_id,
  user,
  uow,
}) {
  const row = found(
    await uow.admin_ops.acknowledgeStaffAssignment(
      assignment_id,
      festival_id,
      user.membership_id,
    ),
    "본인에게 배정된 업무를 찾을 수 없습니다.",
  );
  return Result(row);
}

export async function crowd_snapshots({ festival_id, uow }) {
  return Result(await uow.admin_ops.listCrowdSnapshots(festival_id));
}

export async function create_crowd_snapshot({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  if (!(await in_festival(uow, "festival_areas", body.area_id, festival_id))) {
    throw bad_request(
      "AREA_SCOPE_MISMATCH",
      "구역이 같은 축제에 속하지 않습니다.",
    );
  }
  if (
    body.program_session_id &&
    !(await in_festival(
      uow,
      "program_sessions",
      body.program_session_id,
      festival_id,
    ))
  ) {
    throw bad_request(
      "FESTIVAL_SCOPE_MISMATCH",
      "프로그램 회차가 같은 축제에 속하지 않습니다.",
    );
  }
  const row = await uow.admin_ops.insertCrowdSnapshot(
    festival_id,
    body,
    user.id,
  );
  await created(uow, context, user, festival_id, "CROWD_SNAPSHOT", row);
  return Result(row, { status: 201 });
}

export async function audit_logs({
  festival_id,
  uow,
  limit,
  action,
  resourceType: resource_type,
  cursor,
}) {
  const results = await uow.admin_ops.listAuditLogs({
    festival_id,
    action,
    resource_type,
    ...cursor_params(cursor, limit),
  });
  const [rows, page] = paged(results, limit);
  return Result(rows, { page });
}

export async function create_export({ festival_id, body, context, user, uow }) {
  const columns = uow.admin_ops.exportColumns(body.resource_type);
  if (!columns) {
    throw bad_request(
      "UNSUPPORTED_EXPORT",
      `내보낼 수 없는 대상입니다: ${body.resource_type}`,
    );
  }
  const rows = await uow.admin_ops.listExportRows(
    body.resource_type,
    festival_id,
  );
  const artifact = uow.exports.build_table_artifact(
    rows,
    columns,
    body.format,
    `${body.resource_type.toLowerCase()}-${festival_id.slice(0, 8)}`,
  );
  const row = await uow.admin_ops.insertCompletedExportJob(
    festival_id,
    body.resource_type,
    { format: body.format, rowCount: rows.length, artifacts: [artifact] },
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "EXPORT",
    body.resource_type,
    row.id,
    { after_data: { format: body.format, rowCount: rows.length } },
  );
  return Result(
    { jobId: row.id, status: row.status, rowCount: rows.length },
    { status: 202 },
  );
}

export async function notification_deliveries({ festival_id, uow }) {
  const list = await uow.admin_ops.listAnnouncementDeliveries(festival_id);
  const calls = await uow.admin_ops.findBookingCallDeliveryStats(festival_id);
  return Result({
    announcements: list,
    bookingCalls: calls,
    channel: {
      type: "WEB_POLL",
      announcementPollSeconds: 30,
      bookingPollSeconds: 10,
      limitation:
        "웹 폴링은 화면이 열려 있는 세션에만 도달합니다. 백그라운드·종료 세션은 도달 보장 범위에서 제외되므로 긴급 상황은 현장 방송 등 오프라인 수단을 병행해야 합니다.",
    },
  });
}
