import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/merchant.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/merchant/businesses",
    auth: "Merchant",
    handle: adapt(service.businesses),
  },
  {
    method: "PATCH",
    path: "/merchant/businesses/{business_id}",
    body: schemas.BusinessPatch,
    auth: "Merchant",
    handle: adapt(service.update_business),
  },
  {
    method: "POST",
    path: "/merchant/businesses/{business_id}/coupons",
    status: 201,
    body: schemas.CouponIn,
    auth: "Merchant",
    handle: adapt(service.create_coupon),
  },
  {
    method: "POST",
    path: "/merchant/coupon-issues/{issue_id}/redeem",
    body: schemas.CouponRedeemIn,
    auth: "Merchant",
    handle: adapt(service.redeem_coupon),
  },
  {
    method: "POST",
    path: "/merchant/coupon-redemptions/{redemption_id}/reverse",
    body: schemas.CouponReverseIn,
    auth: "Merchant",
    handle: adapt(service.reverse_coupon),
  },
  {
    method: "POST",
    path: "/merchant/businesses/{business_id}/events",
    status: 201,
    body: schemas.BusinessEventIn,
    auth: "Merchant",
    handle: adapt(service.record_business_event),
  },
  {
    method: "GET",
    path: "/merchant/businesses/{business_id}/performance",
    auth: "Merchant",
    handle: adapt(service.performance),
  },
];
