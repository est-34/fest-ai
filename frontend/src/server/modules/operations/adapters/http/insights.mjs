import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/insights.mjs";

export default [
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/dashboard",
    scoped: true,
    query: z.object({
      areaId: z.string().nullable().default(null),
      timeFrom: z.iso
        .datetime({ offset: true, local: true })
        .nullable()
        .default(null),
      timeTo: z.iso
        .datetime({ offset: true, local: true })
        .nullable()
        .default(null),
    }),
    handle: adapt(service.dashboard),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/risk-brief",
    scoped: true,
    query: z.object({ include_resolved: z.stringbool().default(false) }),
    handle: adapt(service.admin_risk_brief),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/recommendation-bias",
    scoped: true,
    query: z.object({
      window_days: z.coerce.number().int().min(1).max(90).default(7),
      max_business_share: z.coerce.number().gt(0).max(1).default(0.6),
      max_category_share: z.coerce.number().gt(0).max(1).default(0.75),
    }),
    handle: adapt(service.admin_recommendation_bias),
  },
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/business-recommendations",
    query: z.object({
      latitude: z.coerce.number().min(-90).max(90).nullable().default(null),
      longitude: z.coerce.number().min(-180).max(180).nullable().default(null),
      category: z.string().nullable().default(null),
      limit: z.coerce.number().int().min(1).max(50).default(10),
      accessibility_required: z.stringbool().default(false),
    }),
    handle: adapt(service.business_recommendations),
  },
];
