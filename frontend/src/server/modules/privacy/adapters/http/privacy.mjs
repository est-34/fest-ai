import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/privacy.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/visitor/privacy",
    auth: "Visitor",
    handle: adapt(service.privacy_notice),
  },
  {
    method: "PATCH",
    path: "/visitor/privacy/consents",
    body: schemas.ConsentPatch,
    auth: "Visitor",
    handle: adapt(service.update_consents),
  },
  {
    method: "GET",
    path: "/visitor/privacy/requests",
    auth: "Visitor",
    handle: adapt(service.my_privacy_requests),
  },
  {
    method: "POST",
    path: "/visitor/privacy/requests",
    status: 201,
    body: schemas.PrivacyRequestIn,
    auth: "Visitor",
    handle: adapt(service.create_privacy_request),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/privacy/policy",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.privacy_policy),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/privacy/requests",
    scoped: true,
    auth: "Manager",
    query: z.object({ status: z.string().nullable().default(null) }),
    handle: adapt(service.privacy_requests),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/privacy/requests/{privacy_request_id}/handle",
    body: schemas.PrivacyRequestPatch,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.handle_privacy_request),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/privacy/purge",
    scoped: true,
    auth: "SuperAdmin",
    handle: adapt(service.run_privacy_purge),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/visitor-identity",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.visitor_identity),
  },
];
