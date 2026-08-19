import {
  created,
  in_festival,
  logged,
  patch_row,
  scoped,
} from "../../../shared/application/common.mjs";
import { Result } from "../../../shared/application/results.mjs";
import { bad_request, found } from "../../../shared/domain/errors.mjs";
import { published_festival } from "../../festival/api.mjs";

const INVITATION_HOURS = 72;
const MIN_COMPARISON_SAMPLE = 5;

export async function public_businesses({ festival_code, category, uow }) {
  const festival = await published_festival(uow, festival_code);
  const rows = await uow.businesses.listPublicBusinesses(festival.id, category);
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return Result(rows, { cacheSeconds: 60 });
}

export async function businesses({ festival_id, status, uow }) {
  const rows = await uow.businesses.listFestivalBusinesses(festival_id, status);
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return Result(rows);
}

export async function create_business({
  festival_id,
  body,
  context,
  user,
  uow,
}) {
  const business = await uow.businesses.upsertBusiness(
    user.organization_id,
    body,
  );
  const row = await uow.businesses.insertFestivalBusiness(
    festival_id,
    business.id,
    body,
  );
  if (body.area_id && body.booth_no) {
    if (
      !(await in_festival(uow, "festival_areas", body.area_id, festival_id))
    ) {
      throw bad_request(
        "AREA_SCOPE_MISMATCH",
        "부스 구역이 같은 축제에 속하지 않습니다.",
      );
    }
    await uow.businesses.insertBooth(row.id, body.area_id, body.booth_no);
  }
  await created(uow, context, user, festival_id, "FESTIVAL_BUSINESS", row);
  return Result(
    { ...row, name: business.name, registrationNo: business.registration_no },
    { status: 201 },
  );
}

export async function update_festival_business({
  festival_id,
  business_id,
  body,
  context,
  user,
  uow,
  if_match,
}) {
  return Result(
    await patch_row(
      uow,
      context,
      user,
      "festival_businesses",
      business_id,
      festival_id,
      body,
      if_match,
    ),
  );
}

export async function review_business({
  festival_id,
  business_id,
  body,
  context,
  user,
  uow,
}) {
  const row = await uow.businesses.reviewBusiness(
    festival_id,
    business_id,
    body.decision,
    body.comment,
    user.id,
  );
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "제출 또는 반려 상태의 업체만 검토할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    body.decision,
    "FESTIVAL_BUSINESS",
    business_id,
    { after_data: row },
  );
  return Result(row);
}

export async function merchant_invitations({ festival_id, business_id, uow }) {
  await scoped(uow, "festival_businesses", business_id, festival_id);
  const invitations = await uow.businesses.listMerchantInvitations(business_id);
  const owner = await uow.businesses.findBusinessOwner(business_id);
  return Result({ invitations, owner });
}

export async function create_merchant_invitation({
  festival_id,
  business_id,
  body,
  context,
  user,
  uow,
}) {
  await scoped(
    uow,
    "festival_businesses",
    business_id,
    festival_id,
    "참여업체를 찾을 수 없습니다.",
  );
  const token = uow.tokens.random_token("mi");
  const row = await uow.businesses.insertMerchantInvitation(
    business_id,
    body.email.toLowerCase(),
    uow.tokens.hash_token(token),
    user.id,
    INVITATION_HOURS,
  );
  await logged(
    uow,
    context,
    user,
    festival_id,
    "INVITE",
    "MERCHANT_ACCOUNT",
    row.id,
    { after_data: { email: row.email, businessId: business_id } },
  );
  return Result(
    {
      ...row,
      inviteToken: token,
      name: body.name,
      expiresInHours: INVITATION_HOURS,
    },
    { status: 201 },
  );
}

export async function revoke_merchant_invitation({
  festival_id,
  business_id,
  invitation_id,
  context,
  user,
  uow,
}) {
  const row = await uow.businesses.revokeMerchantInvitation(
    invitation_id,
    business_id,
    festival_id,
  );
  if (!row) {
    throw bad_request(
      "INVALID_STATE_TRANSITION",
      "대기 중인 초대만 회수할 수 있습니다.",
    );
  }
  await logged(
    uow,
    context,
    user,
    festival_id,
    "REVOKE",
    "MERCHANT_ACCOUNT",
    invitation_id,
    { after_data: row },
  );
  return Result(row);
}

export async function deactivate_business_merchant({
  festival_id,
  business_id,
  context,
  user,
  uow,
}) {
  const business = found(
    await uow.businesses.findBusinessOwnerMembership(business_id, festival_id),
  );
  if (!business.owner_membership_id) {
    throw bad_request(
      "MERCHANT_NOT_LINKED",
      "이 업체에 연결된 상인 계정이 없습니다.",
    );
  }
  await uow.businesses.deactivateMerchantMembership(
    business.owner_membership_id,
  );
  await uow.businesses.clearBusinessOwner(business_id);
  await logged(
    uow,
    context,
    user,
    festival_id,
    "DEACTIVATE",
    "MERCHANT_ACCOUNT",
    business.owner_membership_id,
    { after_data: { businessId: business_id } },
  );
  return Result(null, { status: 204 });
}

export async function business_performance({ festival_id, uow }) {
  const rows = await uow.businesses.listBusinessPerformance(festival_id);
  for (const row of rows) {
    row.redemption_rate = row.coupons_issued
      ? Number(((row.coupons_redeemed / row.coupons_issued) * 100).toFixed(1))
      : null;
    row.visit_rate = row.impressions
      ? Number(((row.visits / row.impressions) * 100).toFixed(1))
      : null;
  }
  const totals = Object.fromEntries(
    ["impressions", "visits", "coupons_issued", "coupons_redeemed"].map(
      (key) => [
        key,
        rows
          .map((row) => row[key])
          .reduce((total, value) => total + Number(value), 0),
      ],
    ),
  );
  totals.businesses = rows.length;
  totals.salesConsented = rows
    .filter((row) => row.sales_consent)
    .reduce((total) => total + 1, 0);
  /** @type {any} */
  let comparison = null;
  if (rows.length >= MIN_COMPARISON_SAMPLE) {
    const rates = rows
      .filter((row) => row.redemption_rate !== null)
      .map((row) => row.redemption_rate)
      .sort((a, b) => a - b);
    comparison = {
      averageRedemptionRate: rates.length
        ? Number(
            (
              rates.reduce((total, value) => total + Number(value), 0) /
              rates.length
            ).toFixed(1),
          )
        : null,
      medianRedemptionRate: rates.length
        ? rates[Math.floor(rates.length / 2)]
        : null,
      averageCouponsIssued: Number(
        (totals.coupons_issued / rows.length).toFixed(1),
      ),
    };
  }
  return Result({
    items: rows,
    totals,
    comparison,
    comparisonSuppressed: comparison === null,
    minComparisonSample: MIN_COMPARISON_SAMPLE,
    salesNotice: "매출은 수집 동의를 받은 업체만 집계합니다.",
  });
}
