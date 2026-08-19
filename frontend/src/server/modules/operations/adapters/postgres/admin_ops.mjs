import {
  all_rows,
  jsonb,
  keyset,
  one,
} from "../../../../infrastructure/db.mjs";

const VISIBLE_TICKET =
  "(ticket_type='COMPLAINT' OR %(role)s<>'FIELD_OPERATOR' OR assignee_id=%(user_id)s OR created_by=%(user_id)s)";

const EXPORT_SOURCES = {
  AUDIT_LOG: [
    `SELECT al.created_at,al.action,al.resource_type,al.resource_id,al.actor_id,
                            u.name AS actor_name,u.email AS actor_email,al.request_id
                     FROM audit_logs al LEFT JOIN users u ON u.id=al.actor_id
                     WHERE al.festival_id=%s ORDER BY al.created_at DESC LIMIT 10000`,
    [
      "created_at",
      "action",
      "resource_type",
      "resource_id",
      "actor_id",
      "actor_name",
      "actor_email",
      "request_id",
    ],
  ],
  OPS_TICKET: [
    `SELECT created_at,ticket_type,title,priority,status,area_id,assignee_id,resolved_at,closed_at
                      FROM ops_tickets WHERE festival_id=%s ORDER BY created_at DESC LIMIT 10000`,
    [
      "created_at",
      "ticket_type",
      "title",
      "priority",
      "status",
      "area_id",
      "assignee_id",
      "resolved_at",
      "closed_at",
    ],
  ],
  BOOKING: [
    `SELECT b.created_at,b.status,b.party_size,b.queue_number,p.title AS program_title,ps.starts_at
                   FROM bookings b JOIN program_sessions ps ON ps.id=b.program_session_id
                   JOIN programs p ON p.id=ps.program_id WHERE b.festival_id=%s ORDER BY b.created_at DESC LIMIT 10000`,
    [
      "created_at",
      "status",
      "party_size",
      "queue_number",
      "program_title",
      "starts_at",
    ],
  ],
};

export class PostgresAdminOpsRepository {
  constructor(session) {
    this.session = session;
  }

  listAnnouncements(festival_id) {
    return all_rows(
      this.session,
      `SELECT *,CASE WHEN ends_at IS NOT NULL AND ends_at<=now()
        AND status IN('ACTIVE','SCHEDULED') THEN 'EXPIRED' ELSE status END AS effective_status
        FROM announcements WHERE festival_id=%s ORDER BY created_at DESC`,
      [festival_id],
    );
  }

  insertAnnouncement(festival_id, title, created_by) {
    return one(
      this.session,
      "INSERT INTO announcements(festival_id,title,created_by) VALUES(%s,%s,%s) RETURNING *",
      [festival_id, title, created_by],
    );
  }

  async createApprovedAnnouncementContent(
    festival_id,
    announcement_id,
    user_id,
    title,
    body,
  ) {
    const item = await one(
      this.session,
      `INSERT INTO content_items(festival_id,content_type,resource_type,resource_id,slug)
        VALUES(%s,'ANNOUNCEMENT','ANNOUNCEMENT',%s,%s) RETURNING *`,
      [festival_id, announcement_id, `announcement-${announcement_id}`],
    );
    const version = await one(
      this.session,
      `INSERT INTO content_versions(content_item_id,author_id,version_no,language,body,status)
        VALUES(%s,%s,1,%s,%s,'APPROVED') RETURNING *`,
      [item.id, user_id, "ko", jsonb({ title, text: body })],
    );
    await this.session.execute(
      "INSERT INTO content_approvals(content_version_id,reviewer_id,decision,comment) VALUES(%s,%s,'APPROVED',%s)",
      [version.id, user_id, "현장 공지 즉시 승인"],
    );
    await this.session.execute(
      "UPDATE content_items SET published_version_id=%s,lifecycle_status='PUBLISHED',updated_at=now() WHERE id=%s",
      [version.id, item.id],
    );
    return version;
  }

  findAnnouncement(announcement_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM announcements WHERE id=%s AND festival_id=%s",
      [announcement_id, festival_id],
    );
  }

  async hasApprovedContentVersion(content_version_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        `SELECT cv.id FROM content_versions cv JOIN content_items ci ON ci.id=cv.content_item_id
        WHERE cv.id=%s AND ci.festival_id=%s AND cv.status='APPROVED'`,
        [content_version_id, festival_id],
      ),
    );
  }

  publishAnnouncementRow(
    festival_id,
    announcement_id,
    content_version_id,
    body,
    status,
    only_draft,
  ) {
    return one(
      this.session,
      `UPDATE announcements SET content_version_id=%s,severity=%s,audience=%s,target_area_ids=%s,
        starts_at=%s,ends_at=%s,status=%s,version=version+1,updated_at=now()
        WHERE id=%s AND festival_id=%s${only_draft ? " AND status='DRAFT'" : ""} RETURNING *`,
      [
        content_version_id,
        body.severity,
        jsonb(body.audience),
        jsonb(body.target_area_ids),
        body.starts_at,
        body.ends_at,
        status,
        announcement_id,
        festival_id,
      ],
    );
  }

  closeAnnouncement(announcement_id, festival_id) {
    return one(
      this.session,
      `UPDATE announcements SET status='CLOSED',ends_at=least(coalesce(ends_at,now()),now()),version=version+1,updated_at=now()
        WHERE id=%s AND festival_id=%s AND status IN('ACTIVE','SCHEDULED') RETURNING *`,
      [announcement_id, festival_id],
    );
  }

  listVisibleTickets(params) {
    return all_rows(
      this.session,
      `SELECT * FROM ops_tickets WHERE festival_id=%(festival_id)s AND ${VISIBLE_TICKET}
        AND (%(status)s::text IS NULL OR status=%(status)s)
        AND ${keyset()}
        ORDER BY created_at DESC,id DESC LIMIT %(limit)s`,
      params,
    );
  }

  insertTicket(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO ops_tickets(festival_id,ticket_type,title,description,area_id,priority,assignee_id,created_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.ticket_type,
        body.title,
        body.description,
        body.area_id,
        body.priority,
        body.assignee_id,
        created_by,
      ],
    );
  }

  insertTicketEvent(
    ticket_id,
    actor_id,
    from_status,
    to_status,
    note,
    attachments = null,
  ) {
    if (attachments === null) {
      return this.session.execute(
        "INSERT INTO ops_ticket_events(ticket_id,actor_id,to_status,note) VALUES(%s,%s,%s,%s)",
        [ticket_id, actor_id, to_status, note],
      );
    }
    return this.session.execute(
      `INSERT INTO ops_ticket_events(ticket_id,actor_id,from_status,to_status,note,attachments)
        VALUES(%s,%s,%s,%s,%s,%s)`,
      [ticket_id, actor_id, from_status, to_status, note, jsonb(attachments)],
    );
  }

  findVisibleTicket(ticket_id, festival_id, role, user_id) {
    return one(
      this.session,
      `SELECT * FROM ops_tickets
        WHERE id=%(ticket_id)s AND festival_id=%(festival_id)s AND ${VISIBLE_TICKET}`,
      { ticket_id, festival_id, role, user_id },
    );
  }

  transitionTicket(ticket_id, status) {
    return one(
      this.session,
      `UPDATE ops_tickets SET status=%(status)s,version=version+1,updated_at=now(),
        resolved_at=CASE WHEN %(status)s='RESOLVED' THEN now() ELSE resolved_at END,
        closed_at=CASE WHEN %(status)s='CLOSED' THEN now() ELSE closed_at END
        WHERE id=%(ticket_id)s RETURNING *`,
      { status, ticket_id },
    );
  }

  listTicketEvents(ticket_id) {
    return all_rows(
      this.session,
      "SELECT * FROM ops_ticket_events WHERE ticket_id=%s ORDER BY created_at",
      [ticket_id],
    );
  }

  listIssueAnalysis(festival_id) {
    return all_rows(
      this.session,
      `SELECT t.id,t.title,t.description,t.priority,t.status,o.topic,o.sentiment,o.urgent,o.note,o.updated_at
        FROM ops_tickets t LEFT JOIN issue_analysis_overrides o ON o.ticket_id=t.id WHERE t.festival_id=%s ORDER BY t.created_at DESC`,
      [festival_id],
    );
  }

  upsertIssueAnalysis(ticket_id, body, updated_by) {
    return one(
      this.session,
      `INSERT INTO issue_analysis_overrides(ticket_id,topic,sentiment,urgent,note,updated_by)
        VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(ticket_id) DO UPDATE SET topic=excluded.topic,sentiment=excluded.sentiment,
        urgent=excluded.urgent,note=excluded.note,updated_by=excluded.updated_by,updated_at=now() RETURNING *`,
      [
        ticket_id,
        body.topic,
        body.sentiment,
        body.urgent,
        body.note,
        updated_by,
      ],
    );
  }

  listSurveys(festival_id) {
    return all_rows(
      this.session,
      `SELECT s.*,
        (SELECT count(*) FROM survey_responses r WHERE r.survey_id=s.id)::int AS response_count,
        coalesce(jsonb_agg(jsonb_build_object('id',q.id,'prompt',q.prompt,'questionType',q.question_type,
          'options',q.options,'required',q.required,'position',q.position) ORDER BY q.position)
          FILTER(WHERE q.id IS NOT NULL),'[]') AS questions
        FROM surveys s LEFT JOIN survey_questions q ON q.survey_id=s.id
        WHERE s.festival_id=%s GROUP BY s.id ORDER BY s.created_at DESC`,
      [festival_id],
    );
  }

  insertSurvey(festival_id, body) {
    return one(
      this.session,
      `INSERT INTO surveys(festival_id,title,description,starts_at,ends_at,status,prevent_duplicates)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.title,
        body.description,
        body.starts_at,
        body.ends_at,
        body.status,
        body.prevent_duplicates,
      ],
    );
  }

  insertSurveyQuestion(survey_id, question, position) {
    return this.session.execute(
      `INSERT INTO survey_questions(survey_id,prompt,question_type,options,required,position)
            VALUES(%s,%s,%s,%s,%s,%s)`,
      [
        survey_id,
        question.prompt,
        question.question_type,
        jsonb(question.options),
        question.required,
        position,
      ],
    );
  }

  findSurvey(survey_id, festival_id) {
    return one(
      this.session,
      "SELECT id,title,prevent_duplicates FROM surveys WHERE id=%s AND festival_id=%s",
      [survey_id, festival_id],
    );
  }

  async countSurveyResponses(survey_id) {
    return (
      await one(
        this.session,
        "SELECT count(*)::int AS count FROM survey_responses WHERE survey_id=%s",
        [survey_id],
      )
    ).count;
  }

  listSurveyQuestions(survey_id) {
    return all_rows(
      this.session,
      "SELECT id,prompt,question_type,position FROM survey_questions WHERE survey_id=%s ORDER BY position",
      [survey_id],
    );
  }

  listSurveyAnswers(survey_id) {
    return all_rows(
      this.session,
      `SELECT sa.question_id,sa.value FROM survey_answers sa
        JOIN survey_responses sr ON sr.id=sa.response_id WHERE sr.survey_id=%s`,
      [survey_id],
    );
  }

  listStaffAssignments(festival_id) {
    return all_rows(
      this.session,
      `SELECT sa.*,u.name AS staff_name,m.role FROM staff_assignments sa
        JOIN memberships m ON m.id=sa.membership_id JOIN users u ON u.id=m.user_id
        WHERE sa.festival_id=%s ORDER BY sa.starts_at,u.name`,
      [festival_id],
    );
  }

  async isStaffAndAreaInFestival(membership_id, area_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        `SELECT 1 FROM memberships m JOIN festivals f ON f.organization_id=m.organization_id
        JOIN festival_areas a ON a.festival_id=f.id WHERE m.id=%s AND a.id=%s AND f.id=%s AND m.status='ACTIVE'`,
        [membership_id, area_id, festival_id],
      ),
    );
  }

  async hasOverlappingStaffAssignment(membership_id, starts_at, ends_at) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM staff_assignments WHERE membership_id=%s AND starts_at<%s AND ends_at>%s",
        [membership_id, ends_at, starts_at],
      ),
    );
  }

  insertStaffAssignment(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO staff_assignments(festival_id,membership_id,area_id,duty_role,task,starts_at,ends_at,created_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.membership_id,
        body.area_id,
        body.duty_role,
        body.task,
        body.starts_at,
        body.ends_at,
        created_by,
      ],
    );
  }

  acknowledgeStaffAssignment(assignment_id, festival_id, membership_id) {
    return one(
      this.session,
      `UPDATE staff_assignments SET acknowledged_at=now(),updated_at=now()
        WHERE id=%s AND festival_id=%s AND membership_id=%s RETURNING *`,
      [assignment_id, festival_id, membership_id],
    );
  }

  listCrowdSnapshots(festival_id) {
    return all_rows(
      this.session,
      `SELECT cs.*,a.name AS area_name,p.title AS program_title
        FROM crowd_snapshots cs JOIN festival_areas a ON a.id=cs.area_id
        LEFT JOIN program_sessions ps ON ps.id=cs.program_session_id LEFT JOIN programs p ON p.id=ps.program_id
        WHERE cs.festival_id=%s ORDER BY cs.captured_at DESC LIMIT 200`,
      [festival_id],
    );
  }

  insertCrowdSnapshot(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO crowd_snapshots(festival_id,area_id,program_session_id,source_type,crowd_level,
        people_count,estimated_wait_min,captured_at,expires_at,created_by) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *`,
      [
        festival_id,
        body.area_id,
        body.program_session_id,
        body.source_type,
        body.crowd_level,
        body.people_count,
        body.estimated_wait_min,
        body.captured_at,
        body.expires_at,
        created_by,
      ],
    );
  }

  listAuditLogs(params) {
    return all_rows(
      this.session,
      `SELECT al.*,u.name AS actor_name,u.email AS actor_email
        FROM audit_logs al LEFT JOIN users u ON u.id=al.actor_id
        WHERE al.festival_id=%(festival_id)s
        AND (%(action)s::text IS NULL OR al.action=%(action)s)
        AND (%(resource_type)s::text IS NULL OR al.resource_type=%(resource_type)s)
        AND ${keyset("created_at", "al")}
        ORDER BY al.created_at DESC,al.id DESC LIMIT %(limit)s`,
      params,
    );
  }

  exportColumns(resource_type) {
    return Object.hasOwn(EXPORT_SOURCES, resource_type)
      ? EXPORT_SOURCES[resource_type][1]
      : null;
  }

  listExportRows(resource_type, festival_id) {
    return all_rows(this.session, EXPORT_SOURCES[resource_type][0], [
      festival_id,
    ]);
  }

  insertCompletedExportJob(festival_id, resource_type, result) {
    return one(
      this.session,
      `INSERT INTO jobs(festival_id,job_type,resource_type,status,result)
        VALUES(%s,'EXPORT',%s,'COMPLETED',%s) RETURNING *`,
      [festival_id, resource_type, jsonb(result)],
    );
  }

  listAnnouncementDeliveries(festival_id) {
    return all_rows(
      this.session,
      `SELECT a.id,a.title,a.severity,a.target_area_ids,a.starts_at,a.status,
        count(nd.id)::int AS delivered_sessions,min(nd.delivered_at) AS first_delivered_at,max(nd.delivered_at) AS last_delivered_at,
        round(extract(epoch FROM min(nd.delivered_at)-a.starts_at))::int AS first_delivery_lag_seconds
        FROM announcements a LEFT JOIN notification_deliveries nd
          ON nd.resource_type='ANNOUNCEMENT' AND nd.resource_id=a.id
        WHERE a.festival_id=%s AND a.status<>'DRAFT' GROUP BY a.id ORDER BY a.starts_at DESC NULLS LAST LIMIT 100`,
      [festival_id],
    );
  }

  findBookingCallDeliveryStats(festival_id) {
    return one(
      this.session,
      `SELECT count(*) FILTER(WHERE b.status='CALLED')::int AS called,
        count(nd.id)::int AS delivered,
        round(avg(extract(epoch FROM nd.delivered_at-b.called_at)))::int AS avg_lag_seconds
        FROM bookings b LEFT JOIN notification_deliveries nd
          ON nd.resource_type='BOOKING_CALL' AND nd.resource_id=b.id
        WHERE b.festival_id=%s AND b.called_at IS NOT NULL`,
      [festival_id],
    );
  }
}
