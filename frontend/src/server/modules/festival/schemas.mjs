import { z } from "zod";
import {
  model,
  ReviewIn,
  timestamp,
  validRange,
} from "../../shared/application/schemas.mjs";

export { ReviewIn };

export const VisitorSessionIn = model({
  language: z.string().max(10).default("ko"),
  accessibility_preferences: z
    .record(z.string(), z.unknown().nonoptional())
    .default({}),
  consents: z.record(z.string(), z.boolean()).default({}),
  area_id: z.string().nullable().default(null),
});

export const FestivalIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  code: z.string().min(2).max(80),
  name: z.string().min(1).max(200),
  description: z.string().max(4000).nullable().default(null),
  timezone: z.string().default("Asia/Seoul"),
  default_language: z.string().default("ko"),
  supported_languages: z.array(z.string()).min(1).default(["ko", "en"]),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const TransportOptionIn = model({
  mode: z.enum(["지하철", "버스", "셔틀", "주차", "자전거", "도보"]),
  label: z.string().min(1).max(200),
  detail: z.string().max(300).default(""),
  status: z.enum(["원활", "보통", "혼잡", "지연"]).default("원활"),
});

export const FestivalPatch = model({
  version: z.int().nullable().default(null),
  name: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  timezone: z.string().nullable().default(null),
  starts_at: timestamp.nullable().default(null),
  ends_at: timestamp.nullable().default(null),
  status: z
    .enum(["DRAFT", "PUBLISHED", "ONGOING", "ENDED", "ARCHIVED"])
    .nullable()
    .default(null),
  default_language: z.string().nullable().default(null),
  supported_languages: z.array(z.string()).nullable().default(null),
  visitor_menus: z.record(z.string(), z.boolean()).nullable().default(null),
  transport: z.array(TransportOptionIn).nullable().default(null),
});

export const AreaIn = model({
  name: z.string().min(1),
  area_type: z.string().min(1),
  description: z.string().max(1000).nullable().default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE"),
});

export const AreaPatch = model({
  version: z.int().nullable().default(null),
  name: z.string().nullable().default(null),
  area_type: z.string().nullable().default(null),
  description: z.string().max(1000).nullable().default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).nullable().default(null),
});

export const FacilityIn = model({
  area_id: z.string(),
  name: z.string().min(1),
  facility_type: z.string().min(1),
  accessibility: z.record(z.string(), z.unknown().nonoptional()).default({}),
  operating_hours: z.record(z.string(), z.unknown().nonoptional()).default({}),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).default("ACTIVE"),
});

export const FacilityPatch = model({
  version: z.int().nullable().default(null),
  area_id: z.string().nullable().default(null),
  name: z.string().nullable().default(null),
  facility_type: z.string().nullable().default(null),
  accessibility: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
  operating_hours: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).nullable().default(null),
});

export const ProgramIn = model({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  summary: z.string().nullable().default(null),
  category: z.string().min(1),
  accessibility: z.record(z.string(), z.unknown().nonoptional()).default({}),
  status: z
    .enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"])
    .default("DRAFT"),
});

export const ProgramPatch = model({
  version: z.int().nullable().default(null),
  slug: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .nullable()
    .default(null),
  title: z.string().nullable().default(null),
  summary: z.string().nullable().default(null),
  category: z.string().nullable().default(null),
  accessibility: z
    .record(z.string(), z.unknown().nonoptional())
    .nullable()
    .default(null),
  status: z
    .enum(["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"])
    .nullable()
    .default(null),
});

export const ProgramSessionIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  area_id: z.string(),
  capacity: z.int().min(0).nullable().default(null),
  status: z.enum(["OPEN", "CLOSED", "CANCELLED", "ENDED"]).default("OPEN"),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const ProgramSessionPatch = model({
  version: z.int().nullable().default(null),
  area_id: z.string().nullable().default(null),
  starts_at: timestamp.nullable().default(null),
  ends_at: timestamp.nullable().default(null),
  capacity: z.int().min(0).nullable().default(null),
  status: z
    .enum(["OPEN", "CLOSED", "CANCELLED", "ENDED"])
    .nullable()
    .default(null),
});

export const CloneFestivalIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  code: z.string().min(2),
  name: z.string().min(1),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const ContentItemIn = model({
  content_type: z.enum(["ANNOUNCEMENT", "PROGRAM"]),
  resource_type: z.string().nullable().default(null),
  resource_id: z.string().nullable().default(null),
  slug: z.string().regex(/^[a-z0-9-]+$/),
});

export const ContentVersionIn = model({
  language: z.string().min(2).max(10),
  body: z.record(z.string(), z.unknown().nonoptional()),
  change_note: z.string().max(1000).nullable().default(null),
});

export const PublishContentIn = model({
  version_id: z.string(),
});

export const AIDecisionIn = model({
  decision: z.string().min(1).max(100),
});
