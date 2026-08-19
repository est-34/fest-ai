import { logged } from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  AppError,
  bad_request,
  conflict,
  unauthorized,
} from "../../../shared/domain/errors.mjs";

async function issue_refresh_token(uow, user_id) {
  const token = uow.tokens.random_token("rt");
  await uow.auth.insertRefreshToken(
    user_id,
    uow.tokens.hash_token(token),
    new Date(Date.now() + uow.policy.refresh_token_days * 86400000),
  );
  return token;
}

async function record_failure(uow, email) {
  await uow.auth.resetExpiredLock(email);
  await uow.auth.incrementLoginFailure(
    email,
    uow.policy.login_max_failures,
    uow.policy.login_lock_minutes,
  );
  await uow.commit();
}

async function valid_invitation(uow, token, lock = false) {
  const row = await uow.auth.findInvitationByHash(
    uow.tokens.hash_token(token),
    lock,
  );
  if (row?.status !== "PENDING" || row.expires_at <= new Date()) {
    throw new AppError(
      410,
      "INVITATION_INVALID",
      "초대 링크가 만료되었거나 사용할 수 없습니다. 운영자에게 재발급을 요청해 주세요.",
    );
  }
  return row;
}

export async function login({ body, context, uow }) {
  const email = body.email.toLowerCase();
  const locked = await uow.auth.findLockState(email);
  if (locked?.locked_until && locked.locked_until > new Date()) {
    throw new AppError(
      429,
      "ACCOUNT_LOCKED",
      "로그인 시도가 많아 잠시 잠겼습니다. 잠시 후 다시 시도해 주세요.",
      [],
      true,
    );
  }
  const row = await uow.auth.findActiveUserForLogin(email);
  if (
    !(await uow.tokens.verify_password(
      body.password,
      row ? row.password_hash : uow.tokens.DUMMY_PASSWORD_HASH,
    )) ||
    !row
  ) {
    await record_failure(uow, email);
    throw unauthorized(undefined, "이메일 또는 비밀번호가 올바르지 않습니다.");
  }
  await uow.auth.clearLoginAttempts(email);
  const refreshToken = await issue_refresh_token(uow, row.id);
  await uow.audit.record({
    festival_id: null,
    actor_id: row.id,
    action: "LOGIN",
    resource_type: "USER",
    resource_id: row.id,
    request_id: context.request_id,
  });
  return Result({
    accessToken: await uow.tokens.access_token(row.id, row.membership_id),
    refreshToken,
    tokenType: "Bearer",
    user: { id: row.id, email: row.email, name: row.name, role: row.role },
  });
}

export async function refresh({ body, context, uow }) {
  const token_hash = uow.tokens.hash_token(body.refresh_token);
  const row = await uow.auth.findValidRefreshToken(token_hash);
  if (!row) {
    const reused = await uow.auth.findRevokedRefreshTokenUser(token_hash);
    if (reused) {
      await uow.auth.revokeUserRefreshTokens(reused.user_id);
      await uow.audit.record({
        festival_id: null,
        actor_id: reused.user_id,
        action: "REFRESH_TOKEN_REUSE",
        resource_type: "USER",
        resource_id: reused.user_id,
        request_id: context.request_id,
      });
      await uow.commit();
    }
    throw unauthorized(
      "TOKEN_EXPIRED",
      "리프레시 토큰이 만료되었거나 폐기되었습니다.",
    );
  }
  await uow.auth.revokeRefreshTokenById(row.refresh_id);
  return Result({
    accessToken: await uow.tokens.access_token(row.id, row.membership_id),
    refreshToken: await issue_refresh_token(uow, row.id),
    tokenType: "Bearer",
  });
}

export async function logout({ body, uow }) {
  await uow.auth.revokeRefreshTokenByHash(
    uow.tokens.hash_token(body.refresh_token),
  );
  return Result(null, { status: 204 });
}

export async function lookup_invitation({ body, uow }) {
  const row = await valid_invitation(uow, body.token);
  return Result({
    email: row.email,
    businessName: row.business_name,
    festivalName: row.festival_name,
    expiresAt: row.expires_at,
    hasAccount: await uow.auth.hasUserByEmail(row.email),
  });
}

export async function accept_invitation({ body, context, uow }) {
  const invitation = await valid_invitation(uow, body.token, true);
  let account = await uow.auth.findUserByEmail(invitation.email);
  let membership = account
    ? await uow.auth.findMerchantMembership(
        account.id,
        invitation.organization_id,
      )
    : null;
  if (account && !membership) {
    throw conflict(
      "EMAIL_ALREADY_REGISTERED",
      "이미 다른 용도로 등록된 이메일입니다. 운영자에게 다른 이메일로 재발급을 요청해 주세요.",
    );
  }
  if (!account) {
    if (!body.password) {
      throw bad_request(
        "PASSWORD_REQUIRED",
        "새 계정에는 비밀번호가 필요합니다.",
      );
    }
    account = await uow.auth.insertUser(
      invitation.email,
      await uow.tokens.hash_password(body.password),
      body.name || invitation.email.split("@")[0],
    );
    membership = await uow.auth.insertMerchantMembership(
      invitation.organization_id,
      account.id,
      [invitation.festival_id],
    );
  } else {
    const scope = [
      ...new Set([
        ...(membership.festival_scope || []),
        invitation.festival_id,
      ]),
    ].sort();
    await uow.auth.updateMembershipScope(membership.id, scope);
  }
  await uow.auth.assignBusinessOwner(
    invitation.festival_business_id,
    membership.id,
  );
  await uow.auth.markInvitationAccepted(invitation.id, membership.id);
  await uow.audit.record({
    festival_id: invitation.festival_id,
    actor_id: account.id,
    action: "ACCEPT_INVITATION",
    resource_type: "MERCHANT_ACCOUNT",
    resource_id: membership.id,
    after_data: {
      businessId: invitation.festival_business_id,
      email: invitation.email,
    },
    request_id: context.request_id,
  });
  return Result({
    accessToken: await uow.tokens.access_token(account.id, membership.id),
    refreshToken: await issue_refresh_token(uow, account.id),
    tokenType: "Bearer",
    user: {
      id: account.id,
      email: account.email,
      name: account.name,
      role: "MERCHANT",
    },
    businessName: invitation.business_name,
  });
}

export async function me({ user }) {
  return Result({
    id: user.id,
    email: user.email,
    name: user.name,
    organizationId: user.organization_id,
    role: user.role,
    festivalScope: user.festival_scope,
  });
}

export async function change_password({ body, context, user, uow }) {
  const row = await uow.auth.findActiveUserPassword(user.id);
  if (
    !row ||
    !(await uow.tokens.verify_password(
      body.current_password,
      row.password_hash,
    ))
  ) {
    throw unauthorized(
      "INVALID_CREDENTIALS",
      "현재 비밀번호가 올바르지 않습니다.",
    );
  }
  await uow.auth.updateUserPassword(
    user.id,
    await uow.tokens.hash_password(body.new_password),
  );
  await uow.auth.revokeUserRefreshTokens(user.id);
  await logged(uow, context, user, null, "PASSWORD_CHANGE", "USER", user.id);
  return Result({
    accessToken: await uow.tokens.access_token(user.id, user.membership_id),
    refreshToken: await issue_refresh_token(uow, user.id),
    tokenType: "Bearer",
  });
}
