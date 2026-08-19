import { z } from "zod";
import { model, ReviewIn } from "../../shared/application/schemas.mjs";
import { CouponIn, CouponRedeemIn } from "../engagement/api.mjs";

export { CouponIn, CouponRedeemIn, ReviewIn };

export const MerchantInviteIn = model({
  email: z.email(),
  name: z.string().min(1).max(100),
});

export const BusinessIn = model({
  registration_no: z.string().min(3).max(50),
  name: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  description: z.string().max(4000).nullable().default(null),
  address: z.record(z.string(), z.unknown().nonoptional()).default({}),
  menu: z.array(z.record(z.string(), z.unknown().nonoptional())).default([]),
  operating_hours: z.record(z.string(), z.unknown().nonoptional()).default({}),
  accessibility: z.record(z.string(), z.unknown().nonoptional()).default({}),
  owner_membership_id: z.string().nullable().default(null),
  area_id: z.string().nullable().default(null),
  booth_no: z.string().max(50).nullable().default(null),
});

export const FestivalBusinessPatch = model({
  version: z.int().nullable().default(null),
  category: z.string().min(1).max(100).nullable().default(null),
  description: z.string().max(4000).nullable().default(null),
  is_sponsored: z.boolean().nullable().default(null),
  esg_participating: z.boolean().nullable().default(null),
  sales_consent: z.boolean().nullable().default(null),
});

export const BusinessPatch = model({
  name: z.string().nullable().default(null),
  category: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  menu: z
    .array(z.record(z.string(), z.unknown().nonoptional()))
    .nullable()
    .default(null),
  operating_hours: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
  accessibility: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
  version: z.int(),
});

export const CouponReverseIn = model({
  reason: z.string().min(1).max(500),
});

export const BusinessEventIn = model({
  event_type: z.enum(["VISIT", "SALE"]),
  sales_amount: z.number().min(0).nullable().default(null),
  source: z.string().min(1).max(100).default("MERCHANT"),
});
