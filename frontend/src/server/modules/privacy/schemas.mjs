import { z } from "zod";
import { model } from "../../shared/application/schemas.mjs";

export const ConsentPatch = model({
  consents: z
    .record(z.string(), z.boolean())
    .refine((value) => Object.keys(value).length > 0),
});

export const PrivacyRequestIn = model({
  request_type: z.enum(["ACCESS", "DELETE"]),
  detail: z.string().max(1000).nullable().default(null),
});

export const PrivacyRequestPatch = model({
  status: z.enum(["IN_PROGRESS", "COMPLETED", "REJECTED"]),
  note: z.string().max(1000).nullable().default(null),
});
