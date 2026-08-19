import {
  created,
  logged,
  scoped,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  found,
  unprocessable,
} from "../../../shared/domain/errors.mjs";
import { validate_content_review } from "../domain.mjs";

export async function versions_by_item(repo, item_ids) {
  const grouped = Object.fromEntries(item_ids.map((item_id) => [item_id, []]));
  if (item_ids.length) {
    for (const version of await repo.listVersionsByItems(item_ids)) {
      grouped[version.content_item_id].push(version);
    }
  }
  return grouped;
}

export async function items({ festival_id, uow }) {
  const rows = await uow.admin_content.listItems(festival_id);
  const grouped = await versions_by_item(
    uow.admin_content,
    rows.map((row) => row.id),
  );
  for (const row of rows) {
    row.versions = grouped[row.id];
  }
  return Result(rows);
}

export async function create_item({ festival_id, body, context, user, uow }) {
  if (Boolean(body.resource_type) !== Boolean(body.resource_id)) {
    throw bad_request(
      "VALIDATION_ERROR",
      "resourceType과 resourceId는 함께 입력해야 합니다.",
    );
  }
  if (
    body.resource_type === "PROGRAM" &&
    !(await uow.admin_content.hasProgramInFestival(
      body.resource_id,
      festival_id,
    ))
  ) {
    throw bad_request(
      "FESTIVAL_SCOPE_MISMATCH",
      "프로그램이 같은 축제에 속하지 않습니다.",
    );
  }
  const row = await uow.admin_content.insertItem(festival_id, body);
  await created(uow, context, user, festival_id, "CONTENT_ITEM", row);
  return Result(row, { status: 201 });
}

export async function item_detail({ festival_id, item_id, uow }) {
  const item = found(await uow.admin_content.findItem(item_id, festival_id));
  item.versions = (await versions_by_item(uow.admin_content, [item_id]))[
    item_id
  ];
  return Result(item);
}

export async function create_version({
  festival_id,
  item_id,
  body,
  context,
  user,
  uow,
}) {
  await scoped(uow, "content_items", item_id, festival_id);
  const row = await uow.admin_content.insertVersion(item_id, user.id, body);
  await created(uow, context, user, festival_id, "CONTENT_VERSION", row);
  return Result(row, { status: 201 });
}

export async function submit_version({
  festival_id,
  version_id,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_content.submitVersion(version_id, festival_id);
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "초안 버전만 검수를 요청할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "SUBMIT_REVIEW",
    "CONTENT_VERSION",
    version_id,
    { after_data: row },
  );
  return Result(row);
}

export async function review_version({
  festival_id,
  version_id,
  body,
  context,
  user,
  uow,
}) {
  const version = found(
    await uow.admin_content.findVersionWithItem(version_id, festival_id),
  );
  validate_content_review(version, user.id, body.decision);
  await uow.admin_content.insertApproval(
    version_id,
    user.id,
    body.decision,
    body.comment,
  );
  const row = await uow.admin_content.updateVersionStatus(
    version_id,
    body.decision,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    body.decision,
    "CONTENT_VERSION",
    version_id,
    { after_data: row },
  );
  return Result(row);
}

export async function publish_item({
  festival_id,
  item_id,
  body,
  context,
  user,
  uow,
}) {
  const target = found(
    await uow.admin_content.findItemWithVersion(
      item_id,
      body.version_id,
      festival_id,
    ),
  );
  if (
    target.content_item_id !== item_id ||
    target.version_status !== "APPROVED"
  ) {
    throw unprocessable(
      "CONTENT_NOT_APPROVED",
      "이 항목의 승인된 버전만 게시할 수 있습니다.",
    );
  }
  const row = await uow.admin_content.publishItem(item_id, body.version_id);
  if (row.resource_type === "PROGRAM") {
    await uow.admin_content.publishProgram(row.resource_id, festival_id);
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "PUBLISH",
    "CONTENT_ITEM",
    item_id,
    { after_data: row },
  );
  return Result(row);
}

export async function unpublish_item({
  festival_id,
  item_id,
  context,
  user,
  uow,
}) {
  const row = await uow.admin_content.unpublishItem(item_id, festival_id);
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "게시 중인 콘텐츠만 종료할 수 있습니다.",
    );
  }
  if (row.resource_type === "PROGRAM") {
    await uow.admin_content.unpublishProgram(row.resource_id);
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "UNPUBLISH",
    "CONTENT_ITEM",
    item_id,
    { after_data: row },
  );
  return Result(row);
}

export async function ai_reviews({ festival_id, status, uow }) {
  return Result(await uow.admin_content.listAiReviews(festival_id, status));
}

export async function ai_decision({ festival_id, review_id, body, user, uow }) {
  const row = found(
    await uow.admin_content.decideAiReview(
      review_id,
      festival_id,
      body.decision,
      user.id,
    ),
  );
  return Result(row);
}
