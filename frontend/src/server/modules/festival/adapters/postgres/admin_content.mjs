import { all_rows, jsonb, one } from "../../../../infrastructure/db.mjs";

const VERSIONS_SQL = `SELECT cv.*,coalesce(jsonb_agg(jsonb_build_object('reviewerId',ca.reviewer_id,
    'decision',ca.decision,'comment',ca.comment,'decidedAt',ca.decided_at)) FILTER(WHERE ca.id IS NOT NULL),'[]') reviews
    FROM content_versions cv LEFT JOIN content_approvals ca ON ca.content_version_id=cv.id
    WHERE cv.content_item_id=ANY(%s::uuid[]) GROUP BY cv.id ORDER BY cv.version_no DESC`;

export class PostgresAdminContentRepository {
  constructor(session) {
    this.session = session;
  }

  listVersionsByItems(item_ids) {
    return all_rows(this.session, VERSIONS_SQL, [item_ids]);
  }

  listItems(festival_id) {
    return all_rows(
      this.session,
      `SELECT ci.*,cv.version_no,cv.language,cv.status AS published_version_status
        FROM content_items ci LEFT JOIN content_versions cv ON cv.id=ci.published_version_id
        WHERE ci.festival_id=%s ORDER BY ci.updated_at DESC`,
      [festival_id],
    );
  }

  async hasProgramInFestival(program_id, festival_id) {
    return Boolean(
      await one(
        this.session,
        "SELECT 1 FROM programs WHERE id=%s AND festival_id=%s",
        [program_id, festival_id],
      ),
    );
  }

  insertItem(festival_id, body) {
    return one(
      this.session,
      "INSERT INTO content_items(festival_id,content_type,resource_type,resource_id,slug) VALUES(%s,%s,%s,%s,%s) RETURNING *",
      [
        festival_id,
        body.content_type,
        body.resource_type,
        body.resource_id,
        body.slug,
      ],
    );
  }

  findItem(item_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM content_items WHERE id=%s AND festival_id=%s",
      [item_id, festival_id],
    );
  }

  insertVersion(item_id, author_id, body) {
    return one(
      this.session,
      `INSERT INTO content_versions(content_item_id,author_id,version_no,language,body,change_note)
        SELECT %(item_id)s,%(created_by)s,coalesce(max(version_no),0)+1,%(language)s,%(value)s,%(change_note)s FROM content_versions
        WHERE content_item_id=%(item_id)s AND language=%(language)s RETURNING *`,
      {
        item_id,
        created_by: author_id,
        language: body.language,
        value: jsonb(body.body),
        change_note: body.change_note,
      },
    );
  }

  submitVersion(version_id, festival_id) {
    return one(
      this.session,
      `UPDATE content_versions cv SET status='IN_REVIEW' FROM content_items ci
        WHERE cv.id=%s AND cv.content_item_id=ci.id AND ci.festival_id=%s AND cv.status='DRAFT' RETURNING cv.*`,
      [version_id, festival_id],
    );
  }

  findVersionWithItem(version_id, festival_id) {
    return one(
      this.session,
      `SELECT cv.*,ci.content_type FROM content_versions cv JOIN content_items ci ON ci.id=cv.content_item_id
        WHERE cv.id=%s AND ci.festival_id=%s`,
      [version_id, festival_id],
    );
  }

  insertApproval(version_id, reviewer_id, decision, comment) {
    return this.session.execute(
      "INSERT INTO content_approvals(content_version_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)",
      [version_id, reviewer_id, decision, comment],
    );
  }

  updateVersionStatus(version_id, decision) {
    return one(
      this.session,
      "UPDATE content_versions SET status=%s WHERE id=%s RETURNING *",
      [decision, version_id],
    );
  }

  findItemWithVersion(item_id, version_id, festival_id) {
    return one(
      this.session,
      `SELECT ci.*,cv.status AS version_status,cv.content_item_id FROM content_items ci
        JOIN content_versions cv ON cv.id=%s WHERE ci.id=%s AND ci.festival_id=%s`,
      [version_id, item_id, festival_id],
    );
  }

  publishItem(item_id, version_id) {
    return one(
      this.session,
      "UPDATE content_items SET published_version_id=%s,lifecycle_status='PUBLISHED',updated_at=now() WHERE id=%s RETURNING *",
      [version_id, item_id],
    );
  }

  publishProgram(program_id, festival_id) {
    return this.session.execute(
      "UPDATE programs SET status='PUBLISHED',updated_at=now(),version=version+1 WHERE id=%s AND festival_id=%s",
      [program_id, festival_id],
    );
  }

  unpublishItem(item_id, festival_id) {
    return one(
      this.session,
      `UPDATE content_items SET lifecycle_status='UNPUBLISHED',updated_at=now()
        WHERE id=%s AND festival_id=%s AND lifecycle_status='PUBLISHED' RETURNING *`,
      [item_id, festival_id],
    );
  }

  unpublishProgram(program_id) {
    return this.session.execute(
      "UPDATE programs SET status='UNPUBLISHED',updated_at=now(),version=version+1 WHERE id=%s",
      [program_id],
    );
  }

  listAiReviews(festival_id, status) {
    return all_rows(
      this.session,
      `SELECT r.*,m.question,m.answer,m.safety_status,m.model_version FROM ai_message_reports r
        JOIN ai_messages m ON m.id=r.message_id JOIN ai_conversations c ON c.id=m.conversation_id
        WHERE c.festival_id=%(festival_id)s AND (%(status)s::text IS NULL OR r.status=%(status)s)
        ORDER BY r.created_at`,
      { festival_id, status },
    );
  }

  decideAiReview(review_id, festival_id, decision, reviewer_id) {
    return one(
      this.session,
      `UPDATE ai_message_reports r SET status='CLOSED',decision=%s,reviewer_id=%s,reviewed_at=now()
        FROM ai_messages m,ai_conversations c WHERE r.id=%s AND r.message_id=m.id AND m.conversation_id=c.id
        AND c.festival_id=%s AND r.status='OPEN' RETURNING r.*`,
      [decision, reviewer_id, review_id, festival_id],
    );
  }
}
