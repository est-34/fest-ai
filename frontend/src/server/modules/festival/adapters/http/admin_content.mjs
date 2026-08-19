import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/admin_content.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/content-items",
    scoped: true,
    handle: adapt(service.items),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-items",
    status: 201,
    body: schemas.ContentItemIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_item),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/content-items/{item_id}",
    scoped: true,
    handle: adapt(service.item_detail),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-items/{item_id}/versions",
    status: 201,
    body: schemas.ContentVersionIn,
    scoped: true,
    auth: "Operator",
    handle: adapt(service.create_version),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-versions/{version_id}/submit",
    scoped: true,
    auth: "Operator",
    handle: adapt(service.submit_version),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-versions/{version_id}/reviews",
    body: schemas.ReviewIn,
    scoped: true,
    auth: "ManagerOrReviewer",
    handle: adapt(service.review_version),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-items/{item_id}/publish",
    body: schemas.PublishContentIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.publish_item),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/content-items/{item_id}/unpublish",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.unpublish_item),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/ai/reviews",
    scoped: true,
    auth: "ManagerOrReviewer",
    query: z.object({ status: z.string().default("OPEN") }),
    handle: adapt(service.ai_reviews),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/ai/reviews/{review_id}/decision",
    body: schemas.AIDecisionIn,
    scoped: true,
    auth: "ManagerOrReviewer",
    handle: adapt(service.ai_decision),
  },
];
