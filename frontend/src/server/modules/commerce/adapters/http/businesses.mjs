import { z } from "zod";
import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as service from "../../application/businesses.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "GET",
    path: "/public/festivals/{festival_code}/businesses",
    query: z.object({ category: z.string().nullable().default(null) }),
    handle: adapt(service.public_businesses),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/businesses",
    scoped: true,
    query: z.object({ status: z.string().nullable().default(null) }),
    handle: adapt(service.businesses),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/businesses",
    status: 201,
    body: schemas.BusinessIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_business),
  },
  {
    method: "PATCH",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}",
    body: schemas.FestivalBusinessPatch,
    scoped: true,
    auth: "Manager",
    if_match: true,
    handle: adapt(service.update_festival_business),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/review",
    body: schemas.ReviewIn,
    scoped: true,
    auth: "ManagerOrReviewer",
    handle: adapt(service.review_business),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/invitations",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.merchant_invitations),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/invitations",
    status: 201,
    body: schemas.MerchantInviteIn,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.create_merchant_invitation),
  },
  {
    method: "POST",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/invitations/{invitation_id}/revoke",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.revoke_merchant_invitation),
  },
  {
    method: "DELETE",
    path: "/admin/festivals/{festival_id}/businesses/{business_id}/merchant",
    status: 204,
    scoped: true,
    auth: "Manager",
    handle: adapt(service.deactivate_business_merchant),
  },
  {
    method: "GET",
    path: "/admin/festivals/{festival_id}/business-performance",
    scoped: true,
    auth: "Manager",
    handle: adapt(service.business_performance),
  },
];
