import {
  changes,
  created,
  logged,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import {
  bad_request,
  conflict,
  forbidden,
} from "../../../shared/domain/errors.mjs";
import { insert_coupon, redeem_issue } from "../../engagement/api.mjs";

async function owned_business(uow, business_id, user, approved = false) {
  const row = await uow.merchant.findOwnedBusiness(
    business_id,
    user.membership_id,
    user.organization_id,
  );
  if (!row) {
    throw forbidden("BUSINESS_SCOPE_DENIED", "본인 업체만 접근할 수 있습니다.");
  }
  if (approved && row.participation_status !== "APPROVED") {
    throw bad_request(
      "BUSINESS_NOT_APPROVED",
      "승인된 참여업체만 사용할 수 있습니다.",
    );
  }
  return row;
}

export async function businesses({ user, uow }) {
  const rows = await uow.merchant.listOwnedBusinesses(user.membership_id);
  rows.sort((a, b) => b.updated_at - a.updated_at);
  return Result(rows);
}

export async function update_business({
  business_id,
  body,
  context,
  user,
  uow,
}) {
  const before = await owned_business(uow, business_id, user);
  if (
    !["DRAFT", "SUBMITTED", "REJECTED", "APPROVED"].includes(
      before.participation_status,
    )
  ) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "수정 가능한 업체 상태가 아닙니다.",
    );
  }
  if (body.name !== null) {
    await uow.merchant.updateBusinessName(before.business_id, body.name);
  }
  const values = changes(body, ["name", "version"]);
  if (!Object.keys(values).length && body.name === null) {
    throw bad_request("VALIDATION_ERROR", "변경할 값이 없습니다.");
  }
  const row = await uow.merchant.resubmitBusiness(
    business_id,
    body.version,
    values,
  );
  if (!row) {
    throw conflict(
      "RESOURCE_VERSION_CONFLICT",
      "업체 정보가 이미 변경되었습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    row.festival_id,
    "SUBMIT",
    "FESTIVAL_BUSINESS",
    business_id,
    { before_data: before, after_data: row },
  );
  return Result(row);
}

export async function create_coupon({ business_id, body, context, user, uow }) {
  const business = await owned_business(uow, business_id, user, true);
  const row = await insert_coupon(uow, business_id, body, user.id);
  await created(uow, context, user, business.festival_id, "COUPON", row);
  return Result(row, { status: 201 });
}

export async function redeem_coupon({ issue_id, body, context, user, uow }) {
  const issue = await uow.merchant.lockOwnedCouponIssue(
    issue_id,
    user.membership_id,
  );
  if (!issue) {
    throw forbidden(
      "BUSINESS_SCOPE_DENIED",
      "본인 업체의 쿠폰만 처리할 수 있습니다.",
    );
  }
  if (issue.issue_token_hash !== uow.tokens.hash_token(body.issue_token)) {
    throw bad_request("INVALID_COUPON_TOKEN", "쿠폰 토큰이 일치하지 않습니다.");
  }
  return Result(
    await redeem_issue(uow, context, issue, user.id, issue.festival_id),
  );
}

export async function reverse_coupon({
  redemption_id,
  body,
  context,
  user,
  uow,
}) {
  const redemption = await uow.merchant.lockOwnedRedemption(
    redemption_id,
    user.membership_id,
  );
  if (!redemption) {
    throw forbidden(
      "BUSINESS_SCOPE_DENIED",
      "본인 업체의 쿠폰 사용만 취소할 수 있습니다.",
    );
  }
  if (redemption.status !== "REDEEMED") {
    throw conflict("INVALID_COUPON_STATUS", "이미 취소된 사용 내역입니다.");
  }
  const row = await uow.merchant.markRedemptionReversed(
    redemption_id,
    body.reason,
  );
  await uow.merchant.restoreCouponIssueStatus(redemption.coupon_issue_id);
  await logged(
    uow,
    context,
    user,
    redemption.festival_id,
    "REVERSE",
    "COUPON_REDEMPTION",
    redemption_id,
    { before_data: redemption, after_data: row },
  );
  return Result(row);
}

export async function record_business_event({
  business_id,
  body,
  context,
  user,
  uow,
}) {
  const business = await owned_business(uow, business_id, user, true);
  if (body.event_type === "SALE" && body.sales_amount === null) {
    throw bad_request("VALIDATION_ERROR", "매출 이벤트에는 금액이 필요합니다.");
  }
  const row = await uow.merchant.insertBusinessEvent(business_id, body);
  await created(
    uow,
    context,
    user,
    business.festival_id,
    "BUSINESS_EVENT",
    row,
  );
  return Result(row, { status: 201 });
}

export async function performance({ business_id, user, uow }) {
  await owned_business(uow, business_id, user);
  const events = await uow.merchant.listEventSummary(business_id);
  const coupons = await uow.merchant.findCouponSummary(business_id);
  return Result({ events, coupons });
}
