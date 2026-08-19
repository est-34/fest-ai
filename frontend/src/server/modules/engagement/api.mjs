import activitiesRoutes from "./adapters/http/activities.mjs";
import bookingsRoutes from "./adapters/http/bookings.mjs";
import rewardsRoutes from "./adapters/http/rewards.mjs";
import visitorRoutes from "./adapters/http/visitor.mjs";
import { insert_coupon, redeem_issue } from "./application/rewards.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [
  ...activitiesRoutes,
  ...bookingsRoutes,
  ...rewardsRoutes,
  ...visitorRoutes,
];
export const { CouponIn, CouponRedeemIn } = schemas;
export { insert_coupon, redeem_issue, schemas };
