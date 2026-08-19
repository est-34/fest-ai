import { z } from "zod";
import {
  model,
  ReviewIn,
  timestamp,
} from "../../shared/application/schemas.mjs";

export { ReviewIn };

export const MetricIn = model({
  name: z.string(),
  category: z.enum(["E", "S", "G"]),
});

export const MetricVersionIn = model({
  formula: z.string().min(1),
  unit: z.string().min(1),
  target: z.number().nullable().default(null),
  source_requirements: z
    .record(z.string(), z.unknown().nonoptional())
    .refine((value) => Object.keys(value).length > 0),
  evidence_required: z.boolean().default(false),
});

export const MeasurementIn = model({
  metric_version_id: z.string(),
  value: z.number(),
  source_type: z.string(),
  source_ref: z.string().nullable().default(null),
  dedupe_key: z.string(),
  measured_at: timestamp,
  supersedes_id: z.string().nullable().default(null),
});

export const MeasurementPatch = model({
  value: z.number().nullable().default(null),
  source_type: z.string().nullable().default(null),
  source_ref: z.string().nullable().default(null),
  measured_at: timestamp.nullable().default(null),
});

export const EvidenceIn = model({
  file_id: z.string(),
  file_hash: z.string(),
  evidence_type: z.string(),
  issued_at: timestamp.nullable().default(null),
});

export const Period = model({
  from_: timestamp,
  to: timestamp,
});

export const EsgReportIn = model({
  title: z.string(),
  period: Period.nonoptional(),
  compare_with_festival_id: z.string().nullable().default(null),
  format: z.enum(["EDITABLE_DOCUMENT", "PDF", "DOCX"]),
});

export const ReportPatch = model({
  edit_metadata: z.record(z.string(), z.unknown().nonoptional()),
});

export const ExportIn = model({
  format: z.enum(["PDF", "DOCX"]),
});
