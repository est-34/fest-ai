import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/activities.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/visitor/activity-profile",
    auth: "Visitor",
    handle: adapt(service.profile),
  },
  {
    method: "GET",
    path: "/visitor/activities/{kind}",
    auth: "Visitor",
    query: z.object({
      limit: z.coerce.number().int().min(1).max(200).default(100),
      cursor: z.string().nullable().default(null),
    }),
    handle: adapt(service.visitor_history),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/activities/{kind}",
    scoped: true,
    auth: "Operator",
    query: z.object({
      limit: z.coerce.number().int().min(1).max(200).default(100),
      cursor: z.string().nullable().default(null),
    }),
    handle: adapt(service.admin_history),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/activities/plogging",
    status: 201,
    body: schemas.PloggingIn,
    scoped: true,
    auth: "Operator",
    idempotency_key: true,
    handle: adapt(service.certify),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/activities/rentals",
    status: 201,
    body: schemas.ContainerRentalIn,
    scoped: true,
    auth: "Operator",
    idempotency_key: true,
    handle: adapt(service.rent),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/activities/rentals/{rental_id}/return",
    scoped: true,
    auth: "Operator",
    idempotency_key: true,
    handle: adapt(service.return_container),
  },
];
