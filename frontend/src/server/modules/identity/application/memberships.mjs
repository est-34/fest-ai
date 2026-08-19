import { created, logged } from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  forbidden,
  found,
} from "../../../shared/domain/errors.mjs";

function same_organization(organization_id, user) {
  if (organization_id !== user.organization_id) throw forbidden();
}

export async function memberships({ organization_id, user, uow }) {
  same_organization(organization_id, user);
  return Result(await uow.memberships.listByOrganization(organization_id));
}

export async function create_membership({
  organization_id,
  body,
  context,
  user,
  uow,
}) {
  same_organization(organization_id, user);
  const account = await uow.memberships.insertUserIfNew(
    body.email,
    await uow.tokens.hash_password(body.password),
    body.name,
  );
  if (!account) {
    throw conflict(
      "EMAIL_ALREADY_REGISTERED",
      "이미 등록된 이메일입니다. 기존 계정에 소속을 추가하려면 계정 담당자에게 문의해 주세요.",
    );
  }
  const row = await uow.memberships.insertMembership(
    organization_id,
    account.id,
    body.role,
    body.festival_scope,
  );
  row.user = account;
  await created(uow, context, user, null, "MEMBERSHIP", row, {
    email: account.email,
    role: body.role,
  });
  return Result(row, { status: 201 });
}

export async function patch_membership({
  organization_id,
  membership_id,
  body,
  context,
  user,
  uow,
}) {
  same_organization(organization_id, user);
  if (
    membership_id === user.membership_id &&
    (body.role !== null || body.status !== null)
  ) {
    throw bad_request(
      "SELF_ROLE_CHANGE_DENIED",
      "본인 소속의 역할과 상태는 다른 최고 관리자가 변경해야 합니다.",
    );
  }
  const before = found(
    await uow.memberships.findById(membership_id, organization_id),
  );
  const row = found(
    await uow.memberships.updateMembership(
      membership_id,
      organization_id,
      body,
    ),
  );
  await logged(
    uow,
    context,
    user,
    null,
    "UPDATE",
    "MEMBERSHIP",
    membership_id,
    { before_data: before, after_data: row },
  );
  return Result(row);
}

export async function deactivate_membership({
  organization_id,
  membership_id,
  context,
  user,
  uow,
}) {
  same_organization(organization_id, user);
  if (membership_id === user.membership_id) {
    throw bad_request(
      "SELF_DEACTIVATION_DENIED",
      "현재 소속은 비활성화할 수 없습니다.",
    );
  }
  const before = found(
    await uow.memberships.findById(membership_id, organization_id),
  );
  await uow.memberships.deactivateMembership(membership_id, organization_id);
  await logged(
    uow,
    context,
    user,
    null,
    "DEACTIVATE",
    "MEMBERSHIP",
    membership_id,
    { before_data: before, after_data: { status: "INACTIVE" } },
  );
  return Result(null, { status: 204 });
}
