import {
  all_rows,
  jsonb,
  one,
  set_clause,
} from "../../../../infrastructure/db.mjs";

export class PostgresAdminDocumentsRepository {
  constructor(session) {
    this.session = session;
  }

  listDocuments(festival_id, role) {
    return all_rows(
      this.session,
      `SELECT id,title,document_type,source_url,allowed_roles,status,updated_at
        FROM internal_documents WHERE festival_id=%s AND status='ACTIVE' AND allowed_roles ? %s
        ORDER BY updated_at DESC`,
      [festival_id, role],
    );
  }

  insertDocument(festival_id, body, created_by) {
    return one(
      this.session,
      `INSERT INTO internal_documents(festival_id,title,document_type,body,source_url,allowed_roles,created_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING id,title,document_type,source_url,allowed_roles,status,created_at`,
      [
        festival_id,
        body.title,
        body.document_type,
        body.body,
        body.source_url,
        jsonb(body.allowed_roles),
        created_by,
      ],
    );
  }

  findActiveDocument(document_id, festival_id) {
    return one(
      this.session,
      "SELECT * FROM internal_documents WHERE id=%s AND festival_id=%s AND status='ACTIVE'",
      [document_id, festival_id],
    );
  }

  updateDocument(document_id, festival_id, values) {
    const [clause, values_params] = set_clause(values);
    return one(
      this.session,
      `UPDATE internal_documents SET ${clause},updated_at=now()
        WHERE id=%s AND festival_id=%s AND status='ACTIVE'
        RETURNING id,title,document_type,source_url,allowed_roles,status,updated_at`,
      [...values_params, document_id, festival_id],
    );
  }

  archiveDocument(document_id, festival_id) {
    return one(
      this.session,
      `UPDATE internal_documents SET status='ARCHIVED',updated_at=now()
        WHERE id=%s AND festival_id=%s AND status='ACTIVE' RETURNING id`,
      [document_id, festival_id],
    );
  }

  searchDocuments(festival_id, role, patterns) {
    return all_rows(
      this.session,
      `SELECT id,title,document_type,body,source_url,updated_at FROM internal_documents
        WHERE festival_id=%(festival_id)s AND status='ACTIVE' AND allowed_roles ? %(role)s AND body ILIKE ANY(%(patterns)s)
        ORDER BY (SELECT count(*) FROM unnest(%(patterns)s::text[]) pattern WHERE body ILIKE pattern) DESC,
                 updated_at DESC LIMIT 5`,
      { festival_id, role, patterns },
    );
  }
}
