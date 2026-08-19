import {
  changes,
  created,
  logged,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import { bad_request, found } from "../../../shared/domain/errors.mjs";
import {
  is_safe_question,
  mask_sensitive,
  search_terms,
} from "../../../shared/domain/text.mjs";

export async function internal_documents({ festival_id, user, uow }) {
  return Result(
    await uow.admin_documents.listDocuments(festival_id, user.role),
  );
}

export async function create_internal_document({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_documents.insertDocument(
    festival_id,
    body,
    user.id,
  );
  await created(uow, context, user, festival_id, "INTERNAL_DOCUMENT", row);
  return Result(row, { status: 201 });
}

export async function update_internal_document({
  festival_id,
  document_id,
  body,
  context,
  user,
  uow,
}) {
  const values = changes(body, []);
  if (!Object.keys(values).length) {
    throw bad_request("VALIDATION_ERROR", "변경할 값이 없습니다.");
  }
  const before = found(
    await uow.admin_documents.findActiveDocument(document_id, festival_id),
  );
  const row = found(
    await uow.admin_documents.updateDocument(document_id, festival_id, values),
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UPDATE",
    "INTERNAL_DOCUMENT",
    document_id,
    { before_data: before, after_data: row },
  );
  return Result(row);
}

export async function archive_internal_document({
  festival_id,
  document_id,
  context,
  user,
  uow,
}) {
  const row = found(
    await uow.admin_documents.archiveDocument(document_id, festival_id),
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "ARCHIVE",
    "INTERNAL_DOCUMENT",
    row.id,
  );
  return Result(null, { status: 204 });
}

export async function search_internal_documents({
  festival_id,
  body,
  user,
  uow,
}) {
  if (!is_safe_question(body.question)) {
    throw bad_request(
      "UNSAFE_QUERY",
      "민감정보 또는 시스템 정보 요청은 검색할 수 없습니다.",
    );
  }
  const patterns = search_terms(body.question).map((term) => `%${term}%`);
  const rows = patterns.length
    ? await uow.admin_documents.searchDocuments(
        festival_id,
        user.role,
        patterns,
      )
    : [];
  const excerpts = rows.map((row) => mask_sensitive(row.body.slice(0, 500)));
  return Result({
    answer: excerpts.length
      ? excerpts.join("\n\n")
      : "권한 범위의 운영 문서에서 근거를 찾지 못했습니다.",
    sources: rows.map((row) => ({
      documentId: row.id,
      title: row.title,
      sourceUrl: row.source_url,
    })),
  });
}
