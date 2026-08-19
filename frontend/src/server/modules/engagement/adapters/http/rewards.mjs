import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/rewards.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/coupons",
    handle: adapt(service.public_coupons),
  },
  {
    method: "GET",
    path: "/visitor/coupons",
    auth: "Visitor",
    handle: adapt(service.my_coupons),
  },
  {
    method: "POST",
    path: "/visitor/coupons/{coupon_id}/issues",
    status: 201,
    auth: "Visitor",
    idempotency_key: true,
    handle: adapt(service.issue_coupon),
  },
  {
    method: "POST",
    path: "/visitor/coupon-issues/{issue_id}/token",
    auth: "Visitor",
    handle: adapt(service.rotate_issue_token),
  },
  {
    method: "GET",
    path: "/visitor/reward-actions",
    auth: "Visitor",
    handle: adapt(service.reward_actions),
  },
  {
    method: "POST",
    path: "/visitor/reward-events",
    status: 201,
    body: schemas.RewardEventIn,
    auth: "Visitor",
    idempotency_key: true,
    handle: adapt(service.create_reward_event),
  },
  {
    method: "GET",
    path: "/visitor/points",
    auth: "Visitor",
    handle: adapt(service.points),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/coupons",
    scoped: true,
    handle: adapt(service.coupons),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/coupons",
    status: 201,
    body: schemas.CouponIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_coupon),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/coupon-redemptions",
    body: schemas.CouponRedeemIn,
    scoped: true,
    auth: "Operator",
    handle: adapt(service.redeem_coupon_on_site),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/reward-campaigns",
    scoped: true,
    handle: adapt(service.reward_campaigns),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/reward-campaigns",
    status: 201,
    body: schemas.RewardCampaignIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_reward_campaign),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/reward-campaigns/{campaign_id}/actions",
    status: 201,
    body: schemas.RewardActionIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_reward_action),
  },
];
