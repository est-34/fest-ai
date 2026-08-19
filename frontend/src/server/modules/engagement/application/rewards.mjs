import { created } from "../../../shared/application/common.mjs";
import { idempotent } from "../../../shared/application/idempotency.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  found,
  isUniqueViolation,
} from "../../../shared/domain/errors.mjs";
import { published_festival } from "../../festival/api.mjs";

export async function redeem_issue(uow, context, issue, actor_id, festival_id) {
  if (issue.status !== "ISSUED" || issue.expired) {
    throw conflict(
      "INVALID_COUPON_STATUS",
      "사용 가능 상태의 쿠폰이 아닙니다.",
    );
  }
  let redemption;
  try {
    redemption = await uow.rewards.insertRedemption(
      issue.id,
      issue.festival_business_id,
      actor_id,
    );
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw conflict("DUPLICATE_ACTION", "이미 사용 처리된 쿠폰입니다.");
  }
  await uow.rewards.markIssueRedeemed(issue.id);
  await uow.rewards.recordBusinessCouponEvent(
    issue.festival_business_id,
    issue.visitor_session_id,
    "COUPON_REDEEM",
  );
  await uow.audit.record({
    festival_id,
    actor_id,
    action: "REDEEM",
    resource_type: "COUPON_ISSUE",
    resource_id: issue.id,
    after_data: redemption,
    request_id: context.request_id,
  });
  return redemption;
}

export async function insert_coupon(uow, business_id, body, created_by) {
  return await uow.rewards.insertCoupon(business_id, body, created_by);
}

export async function public_coupons({ festival_code, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.rewards.listPublicCoupons(festival.id);
  return Result(rows, { cacheSeconds: 30 });
}

export async function my_coupons({ visitor, uow }) {
  return Result(await uow.rewards.listVisitorCoupons(visitor.id));
}

export async function issue_coupon({
  coupon_id,
  visitor,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `coupon:${visitor.id}:${coupon_id}`,
    body: {},
    async work() {
      const coupon = found(
        await uow.rewards.lockIssuableCoupon(coupon_id, visitor.festival_id),
        "발급 가능한 쿠폰을 찾을 수 없습니다.",
      );
      const counts = await uow.rewards.countCouponIssues(visitor.id, coupon_id);
      if (counts.total >= coupon.issue_limit) {
        throw conflict("CAPACITY_EXCEEDED", "쿠폰이 모두 발급되었습니다.");
      }
      if (counts.mine >= coupon.per_visitor_limit) {
        throw conflict(
          "ACTION_LIMIT_EXCEEDED",
          "방문객별 쿠폰 발급 한도를 초과했습니다.",
        );
      }
      const token = uow.tokens.random_token("cp");
      let row;
      try {
        row = await uow.rewards.insertCouponIssue(
          coupon_id,
          visitor.id,
          uow.tokens.hash_token(token),
          coupon.valid_until,
        );
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw conflict("DUPLICATE_ACTION", "이미 발급받은 쿠폰입니다.");
      }
      await uow.rewards.recordBusinessCouponEvent(
        coupon.festival_business_id,
        visitor.id,
        "COUPON_ISSUE",
      );
      return [
        201,
        {
          ...row,
          issueToken: token,
          couponName: coupon.name,
          businessName: coupon.business_name,
        },
      ];
    },
  });
}

export async function rotate_issue_token({ issue_id, visitor, uow }) {
  const issue = found(
    await uow.rewards.lockVisitorCouponIssue(issue_id, visitor.id),
    "발급받은 쿠폰을 찾을 수 없습니다.",
  );
  if (issue.status !== "ISSUED" || issue.expired) {
    throw conflict(
      "INVALID_COUPON_STATUS",
      "사용 가능 상태의 쿠폰만 재발급할 수 있습니다.",
    );
  }
  const token = uow.tokens.random_token("cp");
  const row = await uow.rewards.updateIssueTokenHash(
    issue_id,
    uow.tokens.hash_token(token),
  );
  return Result({ ...row, issueToken: token, couponName: issue.name });
}

export async function reward_actions({ visitor, uow }) {
  const rows = await uow.rewards.listVisitorRewardActions(
    visitor.id,
    visitor.festival_id,
  );
  return Result(
    rows.map((row) => ({
      id: row.id,
      action_type: row.action_type,
      points: row.points,
      verification_type: row.verification_type,
      name: row.rule?.name ?? row.action_type,
      location: row.rule?.location ?? "",
      completed: row.earned_count >= row.per_user_limit,
    })),
  );
}

export async function create_reward_event({
  body,
  visitor,
  uow,
  idempotency_key,
}) {
  return await idempotent(uow, {
    key: idempotency_key,
    scope: `reward:${visitor.id}:${body.reward_action_id}`,
    body,
    async work() {
      const action = found(
        await uow.rewards.lockActiveRewardAction(
          body.reward_action_id,
          visitor.festival_id,
        ),
        "참여 가능한 리워드 행동을 찾을 수 없습니다.",
      );
      const count = await uow.rewards.countVisitorRewardActionEvents(
        body.reward_action_id,
        visitor.id,
      );
      if (count >= action.per_user_limit) {
        throw conflict(
          "ACTION_LIMIT_EXCEEDED",
          "행동별 참여 한도를 초과했습니다.",
        );
      }
      const allowed_keys = action.rule?.verificationKeys;
      if (
        (action.verification_type !== "SELF" || allowed_keys?.length) &&
        (!Array.isArray(allowed_keys) ||
          !allowed_keys.includes(body.verification_key))
      ) {
        throw bad_request(
          "INVALID_VERIFICATION",
          "유효하지 않은 행동 인증 값입니다.",
        );
      }
      const today_points = await uow.rewards.sumTodayCampaignPoints(
        visitor.id,
        action.campaign_id,
      );
      if (today_points + action.points > action.daily_point_limit) {
        throw conflict(
          "DAILY_POINT_LIMIT_EXCEEDED",
          "일일 포인트 한도를 초과했습니다.",
        );
      }
      let event;
      try {
        event = await uow.rewards.insertRewardEvent(body, visitor.id);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw conflict("DUPLICATE_ACTION", "이미 인증된 행동입니다.");
      }
      const ledger = await uow.rewards.insertRewardPointLedger(
        visitor.id,
        event.id,
        action.points,
        action.action_type,
      );
      return [201, { event, points: ledger.points_delta }];
    },
  });
}

export async function points({ visitor, uow }) {
  const ledger = await uow.rewards.listPointLedger(visitor.id);
  return Result({
    balance: ledger
      .map((row) => row.points_delta)
      .reduce((total, value) => total + Number(value), 0),
    ledger,
  });
}

export async function coupons({ festival_id, business_id, uow }) {
  return Result(
    await uow.rewards.listBusinessCoupons(festival_id, business_id),
  );
}

export async function create_coupon({
  festival_id,
  business_id,
  body,
  context,
  user,
  uow,
}) {
  if (
    !(await uow.rewards.isApprovedBusinessInFestival(business_id, festival_id))
  ) {
    throw bad_request(
      "BUSINESS_NOT_APPROVED",
      "승인된 참여업체만 쿠폰을 발행할 수 있습니다.",
    );
  }
  const row = await insert_coupon(uow, business_id, body, user.id);
  await created(uow, context, user, festival_id, "COUPON", row);
  return Result(row, { status: 201 });
}

export async function redeem_coupon_on_site({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const issue = await uow.rewards.lockCouponIssueByToken(
    uow.tokens.hash_token(body.issue_token),
    festival_id,
  );
  if (!issue) {
    throw bad_request(
      "INVALID_COUPON_TOKEN",
      "이 축제에서 발급된 쿠폰을 찾을 수 없습니다.",
    );
  }
  const redemption = await redeem_issue(
    uow,
    context,
    issue,
    user.id,
    festival_id,
  );
  return Result({ ...redemption, couponName: issue.name });
}

export async function reward_campaigns({ festival_id, uow }) {
  return Result(await uow.rewards.listRewardCampaigns(festival_id));
}

export async function create_reward_campaign({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.rewards.insertRewardCampaign(
    festival_id,
    body,
    user.id,
  );
  await created(uow, context, user, festival_id, "REWARD_CAMPAIGN", row);
  return Result(row, { status: 201 });
}

export async function create_reward_action({
  festival_id,
  campaign_id,
  body,
  context,
  user,
  uow,
}) {
  if (
    body.verification_type !== "SELF" &&
    (!Array.isArray(body.rule.verificationKeys) ||
      !body.rule.verificationKeys.length ||
      !body.rule.verificationKeys.every(
        (key) => typeof key === "string" && key.trim(),
      ))
  ) {
    throw bad_request(
      "VERIFICATION_KEYS_REQUIRED",
      "SELF가 아닌 인증 방식은 rule.verificationKeys에 인증 값을 1개 이상 등록해야 합니다.",
    );
  }
  const row = found(
    await uow.rewards.insertRewardAction(festival_id, campaign_id, body),
  );
  await created(uow, context, user, festival_id, "REWARD_ACTION", row);
  return Result(row, { status: 201 });
}
