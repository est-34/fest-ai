import { z } from "zod";
import {
  model,
  timestamp,
  validRange,
} from "../../shared/application/schemas.mjs";

export const VisitorAreaIn = model({
  area_id: z.string().nullable().default(null),
  source: z.enum(["QR", "MANUAL"]).default("MANUAL"),
});

export const VisitorPreferencesPatch = model({
  language: z.string().min(2).max(10).nullable().default(null),
  accessibility_preferences: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
});

export const ConversationIn = model({
  festival_code: z.string().nullable().default(null),
  language: z.string().max(10).default("ko"),
});

export const MessageIn = model({
  message: z.string().min(1).max(1000),
  context: z.record(z.string(), z.unknown().nonoptional()).default({}),
});

export const ReportMessageIn = model({
  reason: z.string().min(1).max(100),
  detail: z.string().max(1000).nullable().default(null),
});

export const SurveyAnswer = model({
  question_id: z.string(),
  value: z.unknown().nonoptional(),
});

export const SurveyResponseIn = model({
  answers: z.array(SurveyAnswer).min(1),
});

export const ComplaintIn = model({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2000),
  category: z.string().max(20).nullable().default(null),
});

export const CoursePlanIn = model({
  interests: z.array(z.string()).max(10).default([]),
  companion_type: z.string().max(50).nullable().default(null),
  duration_min: z.int().min(30).max(720),
  starts_at: timestamp.nullable().default(null),
  area_id: z.string().nullable().default(null),
  accessibility: z.record(z.string(), z.unknown().nonoptional()).default({}),
  excluded_program_ids: z.array(z.string()).default([]),
});

export const BookingIn = model({
  party_size: z.int().min(1).max(20).default(1),
});

export const BookingStatusIn = model({
  status: z.enum(["CALLED", "NO_SHOW", "COMPLETED"]),
  note: z.string().max(500).nullable().default(null),
});

export const CouponIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  name: z.string().min(1).max(200),
  description: z.string().nullable().default(null),
  benefit_type: z.enum(["FIXED", "PERCENT", "GIFT"]),
  benefit_value: z.number().min(0),
  issue_limit: z.int().gt(0),
  per_visitor_limit: z.int().gt(0).default(1),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const CouponRedeemIn = model({
  issue_token: z.string().regex(/^cp_/),
});

export const RewardCampaignIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  name: z.string().min(1).max(200),
  daily_point_limit: z.int().gt(0),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const RewardActionIn = model({
  action_type: z.string().min(1).max(100),
  verification_type: z.string().min(1).max(100),
  points: z.int().gt(0),
  per_user_limit: z.int().gt(0).default(1),
  rule: z.record(z.string(), z.unknown().nonoptional()).default({}),
});

export const RewardEventIn = model({
  reward_action_id: z.string(),
  verification_key: z.string().min(1).max(200),
  evidence: z.record(z.string(), z.unknown().nonoptional()).default({}),
  occurred_at: timestamp.nullable().default(null),
});

export const PloggingIn = model({
  visitor_code: z.string().min(10).max(64),
  bag_count: z.int().min(1).max(20),
  location: z.string().min(1).max(200),
});

export const ContainerRentalIn = model({
  visitor_code: z.string().min(10).max(64),
  container_type: z.enum(["CUP", "BOWL", "TUMBLER"]),
  quantity: z.int().min(1).max(20),
  station: z.string().min(1).max(200),
});
