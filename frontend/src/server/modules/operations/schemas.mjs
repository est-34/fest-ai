import { z } from "zod";
import {
  model,
  timestamp,
  validRange,
} from "../../shared/application/schemas.mjs";

export const AnnouncementIn = model({
  title: z.string().min(1).max(200),
});

export const AnnouncementPatch = model({
  title: z.string().nullable().default(null),
  severity: z.enum(["INFO", "WARNING"]).nullable().default(null),
  audience: z.array(z.string()).nullable().default(null),
  target_area_ids: z.array(z.string()).nullable().default(null),
  starts_at: timestamp.nullable().default(null),
  ends_at: timestamp.nullable().default(null),
  version: z.int(),
});

export const PublishAnnouncementIn = model({
  starts_at: timestamp,
  ends_at: timestamp.nullable().default(null),
  severity: z.enum(["INFO", "WARNING", "EMERGENCY"]),
  audience: z.array(z.string()).min(1),
  target_area_ids: z.array(z.string()).default([]),
  content_version_id: z.string(),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const AnnouncementDraftIn = model({
  starts_at: timestamp,
  ends_at: timestamp.nullable().default(null),
  severity: z.enum(["INFO", "WARNING", "EMERGENCY"]),
  audience: z.array(z.string()).min(1),
  target_area_ids: z.array(z.string()).default([]),
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(4000),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const SurveyQuestionIn = model({
  prompt: z.string().min(1).max(500),
  question_type: z.enum(["RATING", "SINGLE_CHOICE", "MULTIPLE_CHOICE", "TEXT"]),
  options: z.array(z.string()).max(20).default([]),
  required: z.boolean().default(false),
}).refine(
  (v) => !v.question_type.endsWith("_CHOICE") || v.options.length > 0,
  "선택형 질문에는 보기가 필요합니다.",
);

export const SurveyIn = model({
  title: z.string().min(1).max(200),
  description: z.string().max(1000).nullable().default(null),
  starts_at: timestamp.nullable().default(null),
  ends_at: timestamp.nullable().default(null),
  prevent_duplicates: z.boolean().default(true),
  status: z.enum(["DRAFT", "ACTIVE"]).default("DRAFT"),
  questions: z.array(SurveyQuestionIn).min(1).max(30),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const SurveyPatch = model({
  version: z.int().nullable().default(null),
  title: z.string().min(1).max(200).nullable().default(null),
  description: z.string().max(1000).nullable().default(null),
  starts_at: timestamp.nullable().default(null),
  ends_at: timestamp.nullable().default(null),
  status: z.enum(["DRAFT", "ACTIVE", "CLOSED"]).nullable().default(null),
});

export const TicketIn = model({
  ticket_type: z.enum(["COMPLAINT", "INCIDENT"]),
  title: z.string().min(1),
  description: z.string().min(1),
  area_id: z.string().nullable().default(null),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "EMERGENCY"]).default("NORMAL"),
  assignee_id: z.string().nullable().default(null),
});

export const TicketPatch = model({
  assignee_id: z.string().nullable().default(null),
  priority: z
    .enum(["LOW", "NORMAL", "HIGH", "EMERGENCY"])
    .nullable()
    .default(null),
  version: z.int(),
});

export const TicketTransitionIn = model({
  to_status: z.enum(["ASSIGNED", "IN_PROGRESS", "RESOLVED", "CLOSED"]),
  note: z.string().max(2000).nullable().default(null),
  attachments: z.array(z.record(z.string(), z.string())).default([]),
});

export const GenericExportIn = model({
  resource_type: z.string(),
  format: z.enum(["CSV", "JSON"]),
});

export const StaffAssignmentIn = model({
  starts_at: timestamp,
  ends_at: timestamp,
  membership_id: z.string(),
  area_id: z.string(),
  duty_role: z.string().min(1).max(100),
  task: z.string().max(1000).nullable().default(null),
}).refine(validRange, "endsAt은 startsAt 이후여야 합니다.");

export const CrowdSnapshotIn = model({
  area_id: z.string(),
  program_session_id: z.string().nullable().default(null),
  source_type: z
    .enum(["MANUAL", "ENTRY", "RESERVATION", "SENSOR"])
    .default("MANUAL"),
  crowd_level: z.enum(["QUIET", "MODERATE", "BUSY", "FULL"]),
  people_count: z.int().min(0).nullable().default(null),
  estimated_wait_min: z.int().min(0).nullable().default(null),
  captured_at: timestamp,
  expires_at: timestamp,
}).refine(
  (v) => Date.parse(v.expires_at) > Date.parse(v.captured_at),
  "expiresAt은 capturedAt 이후여야 합니다.",
);

export const InternalDocumentIn = model({
  title: z.string().min(1).max(200),
  document_type: z.string().min(1).max(100),
  body: z.string().min(1).max(100000),
  source_url: z.string().nullable().default(null),
  allowed_roles: z
    .array(
      z.enum([
        "SUPER_ADMIN",
        "FESTIVAL_MANAGER",
        "FIELD_OPERATOR",
        "MERCHANT",
        "REVIEWER",
      ]),
    )
    .default(["SUPER_ADMIN", "FESTIVAL_MANAGER"]),
});

export const InternalDocumentPatch = model({
  title: z.string().min(1).max(200).nullable().default(null),
  document_type: z.string().min(1).max(100).nullable().default(null),
  body: z.string().min(1).max(100000).nullable().default(null),
  source_url: z.string().nullable().default(null),
  allowed_roles: z
    .array(
      z.enum([
        "SUPER_ADMIN",
        "FESTIVAL_MANAGER",
        "FIELD_OPERATOR",
        "MERCHANT",
        "REVIEWER",
      ]),
    )
    .min(1)
    .nullable()
    .default(null),
});

export const InternalSearchIn = model({
  question: z.string().min(2).max(1000),
});

export const IssueAnalysisPatch = model({
  topic: z.string().min(1).max(100),
  sentiment: z.enum(["POSITIVE", "NEUTRAL", "NEGATIVE"]),
  urgent: z.boolean().default(false),
  note: z.string().max(1000).nullable().default(null),
});
