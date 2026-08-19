import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

export class PostgresVisitorRepository {
  constructor(session) {
    this.session = session;
  }

  readArea(visitor_id, valid_hours) {
    const current_area = `CASE WHEN area_assigned_at>now()-make_interval(hours => ${valid_hours}) THEN current_area_id END`;
    return one(
      this.session,
      `SELECT ${current_area} AS area_id,area_source,area_assigned_at,
        (SELECT name FROM festival_areas fa WHERE fa.id=${current_area}) AS area_name
        FROM visitor_sessions WHERE id=%s`,
      [visitor_id],
    );
  }

  findSessionConsents(visitor_id) {
    return one(
      this.session,
      "SELECT consents FROM visitor_sessions WHERE id=%s",
      [visitor_id],
    );
  }

  listCourseCandidates(
    festival_id,
    starts_at,
    excluded_program_ids,
    interests,
    area_id,
    accessibility,
  ) {
    const params = [festival_id, starts_at, excluded_program_ids];
    const clauses = [
      "ps.festival_id=%s",
      "ps.status='OPEN'",
      "p.status='PUBLISHED'",
      "ps.starts_at>=%s",
      "NOT (p.id=ANY(%s::uuid[]))",
    ];
    for (const [clause, value] of [
      ["p.category=ANY(%s)", interests],
      ["ps.area_id=%s", area_id],
      [
        "p.accessibility @> %s",
        Object.keys(accessibility).length ? jsonb(accessibility) : null,
      ],
    ]) {
      if (Array.isArray(value) ? value.length : value) {
        clauses.push(clause);
        params.push(value);
      }
    }
    return all_rows(
      this.session,
      `SELECT ps.id,ps.starts_at,ps.ends_at,p.id AS program_id,p.title,p.category,a.name AS area_name
        FROM program_sessions ps JOIN programs p ON p.id=ps.program_id JOIN festival_areas a ON a.id=ps.area_id
        WHERE ${clauses.join(" AND ")} ORDER BY ps.starts_at LIMIT 50`,
      params,
    );
  }

  async hasOwnedConversation(conversation_id, visitor_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM ai_conversations WHERE id=%s AND visitor_session_id=%s",
        [conversation_id, visitor_id],
      ),
    );
  }

  endSession(visitor_id) {
    return this.session.execute(
      `UPDATE visitor_sessions SET ended_at=now(),accessibility_preferences='{}',consents='{}',
        current_area_id=NULL,area_source=NULL,area_assigned_at=NULL WHERE id=%s`,
      [visitor_id],
    );
  }

  updateArea(visitor_id, area_id, area_source) {
    return this.session.execute(
      `UPDATE visitor_sessions SET current_area_id=%(area_id)s,area_source=%(area_source)s,
        area_assigned_at=CASE WHEN %(area_id)s::uuid IS NULL THEN NULL ELSE now() END WHERE id=%(visitor_id)s`,
      { area_id, area_source, visitor_id },
    );
  }

  findFestivalLanguages(festival_id) {
    return one(
      this.session,
      "SELECT supported_languages,default_language FROM festivals WHERE id=%s",
      [festival_id],
    );
  }

  updatePreferences(visitor_id, language, accessibility_preferences) {
    return one(
      this.session,
      `UPDATE visitor_sessions SET language=%s,accessibility_preferences=coalesce(%s,accessibility_preferences)
        WHERE id=%s RETURNING id,language,accessibility_preferences,expires_at`,
      [
        language,
        accessibility_preferences !== null
          ? jsonb(accessibility_preferences)
          : null,
        visitor_id,
      ],
    );
  }

  listVisitorAnnouncements(festival_id, area_id) {
    return all_rows(
      this.session,
      `SELECT a.id,a.title,a.severity,a.audience,a.target_area_ids,a.starts_at,a.ends_at,
        cv.body,cv.language,a.updated_at FROM announcements a JOIN content_versions cv ON cv.id=a.content_version_id
        WHERE a.festival_id=%(festival_id)s AND a.status IN ('ACTIVE','SCHEDULED') AND a.starts_at<=now()
          AND (a.ends_at IS NULL OR a.ends_at>now()) AND a.audience ? 'VISITOR' AND cv.status='APPROVED'
          AND (a.target_area_ids='[]'::jsonb OR a.severity='EMERGENCY'
               OR (%(area_id)s::uuid IS NOT NULL AND a.target_area_ids ? %(area_id)s::text))
        ORDER BY CASE a.severity WHEN 'EMERGENCY' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END,a.starts_at DESC`,
      { festival_id, area_id },
    );
  }

  findActiveSurvey(survey_id, festival_id) {
    return one(
      this.session,
      `SELECT * FROM surveys WHERE id=%s AND festival_id=%s AND status='ACTIVE'
        AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>now())`,
      [survey_id, festival_id],
    );
  }

  listSurveyQuestions(survey_id) {
    return all_rows(
      this.session,
      "SELECT id,required FROM survey_questions WHERE survey_id=%s",
      [survey_id],
    );
  }

  insertSurveyResponse(survey_id, visitor_id) {
    return one(
      this.session,
      "INSERT INTO survey_responses(survey_id,visitor_session_id) VALUES(%s,%s) RETURNING id,created_at",
      [survey_id, visitor_id],
    );
  }

  insertSurveyAnswer(response_id, question_id, value) {
    return this.session.execute(
      "INSERT INTO survey_answers(response_id,question_id,value) VALUES(%s,%s,%s)",
      [response_id, question_id, jsonb(value)],
    );
  }

  insertComplaint(festival_id, title, description, priority) {
    return one(
      this.session,
      `INSERT INTO ops_tickets(festival_id,ticket_type,title,description,priority)
        VALUES(%s,'COMPLAINT',%s,%s,%s) RETURNING id,status,priority,created_at`,
      [festival_id, title, description, priority],
    );
  }

  insertCoursePlan(visitor_id, preferences, duration_min) {
    return one(
      this.session,
      "INSERT INTO course_plans(visitor_session_id,input_preferences,expected_duration_min) VALUES(%s,%s,%s) RETURNING *",
      [visitor_id, jsonb(preferences), duration_min],
    );
  }

  insertCourseItem(plan_id, session_id, sequence, reason) {
    return one(
      this.session,
      `INSERT INTO course_items(course_plan_id,program_session_id,sequence_no,recommendation_reason)
            VALUES(%s,%s,%s,%s) RETURNING *`,
      [plan_id, session_id, sequence, reason],
    );
  }

  findFestivalIdByCode(festival_code) {
    return one(this.session, "SELECT id FROM festivals WHERE code=%s", [
      festival_code,
    ]);
  }

  insertConversation(festival_id, visitor_id, language) {
    return one(
      this.session,
      "INSERT INTO ai_conversations(festival_id,visitor_session_id,language) VALUES(%s,%s,%s) RETURNING id,language,created_at",
      [festival_id, visitor_id, language],
    );
  }

  insertBlockedMessage(conversation_id, question, answer, fallback, context) {
    return one(
      this.session,
      `INSERT INTO ai_messages(conversation_id,question,answer,safety_status,fallback,context)
            VALUES(%s,%s,%s,'BLOCKED',%s,%s) RETURNING *`,
      [conversation_id, question, answer, jsonb(fallback), jsonb(context)],
    );
  }

  searchApprovedSources(festival_id, patterns) {
    return all_rows(
      this.session,
      `SELECT content_version_id,body,language,content_type,resource_type,slug,updated_at,festival_code
        FROM (SELECT cv.id AS content_version_id,cv.body,cv.language,ci.content_type,ci.resource_type,
                ci.slug,ci.updated_at,f.code AS festival_code,
                coalesce(cv.body->>'title','') AS title,
                coalesce(cv.body->>'title','') || ' ' || coalesce(cv.body->>'summary','') || ' ' ||
                coalesce(cv.body->>'description','') || ' ' || coalesce(cv.body->>'text','') AS haystack
              FROM content_items ci
              JOIN content_versions cv ON cv.id=ci.published_version_id JOIN festivals f ON f.id=ci.festival_id
              WHERE ci.festival_id=%(festival_id)s AND ci.lifecycle_status='PUBLISHED' AND cv.status='APPROVED') candidates
        WHERE haystack ILIKE ANY(%(patterns)s)
        ORDER BY (SELECT count(*) FROM unnest(%(patterns)s::text[]) pattern WHERE haystack ILIKE pattern) DESC,
                 (SELECT count(*) FROM unnest(%(patterns)s::text[]) pattern WHERE title ILIKE pattern) DESC,
                 updated_at DESC, slug LIMIT 3`,
      { festival_id, patterns },
    );
  }

  async hasActiveVisitorSession(visitor_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT id FROM visitor_sessions WHERE id=%s AND festival_id=%s AND ended_at IS NULL AND expires_at>now() FOR SHARE",
        [visitor_id, festival_id],
      ),
    );
  }

  insertAiMessage({
    conversation_id,
    question,
    answer,
    safety_status,
    freshness_at,
    fallback,
    context,
  }) {
    return one(
      this.session,
      `INSERT INTO ai_messages(conversation_id,question,answer,safety_status,freshness_at,fallback,context)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        conversation_id,
        question,
        answer,
        safety_status,
        freshness_at,
        fallback ? jsonb(fallback) : null,
        jsonb(context),
      ],
    );
  }

  insertAiMessageSource(message_id, content_version_id, rank) {
    return this.session.execute(
      "INSERT INTO ai_message_sources(message_id,content_version_id,rank) VALUES(%s,%s,%s)",
      [message_id, content_version_id, rank],
    );
  }

  listConversationMessages(conversation_id) {
    return all_rows(
      this.session,
      `SELECT m.id,m.question,m.answer,m.safety_status,m.freshness_at,m.fallback,m.created_at,
        coalesce(jsonb_agg(jsonb_build_object('contentVersionId',s.content_version_id,'rank',s.rank) ORDER BY s.rank)
          FILTER(WHERE s.content_version_id IS NOT NULL),'[]') AS sources FROM ai_messages m
        LEFT JOIN ai_message_sources s ON s.message_id=m.id WHERE m.conversation_id=%s GROUP BY m.id ORDER BY m.created_at`,
      [conversation_id],
    );
  }

  findOwnedMessage(message_id, visitor_id) {
    return one(
      this.session,
      `SELECT m.id FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id
        WHERE m.id=%s AND c.visitor_session_id=%s`,
      [message_id, visitor_id],
    );
  }

  insertMessageReport(message_id, visitor_id, reason, detail) {
    return one(
      this.session,
      `INSERT INTO ai_message_reports(message_id,visitor_session_id,reason,detail)
        VALUES(%s,%s,%s,%s) RETURNING id,status,created_at`,
      [message_id, visitor_id, reason, detail],
    );
  }
}
