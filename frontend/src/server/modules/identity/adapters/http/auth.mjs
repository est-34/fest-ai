import { adapt } from "../../../../shared/adapters/http/http.mjs";
import * as authService from "../../application/auth.mjs";
import * as membershipService from "../../application/memberships.mjs";
import * as schemas from "../../schemas.mjs";

export default [
  {
    method: "POST",
    path: "/auth/login",
    body: schemas.LoginIn,
    handle: adapt(authService.login),
  },
  {
    method: "POST",
    path: "/auth/refresh",
    body: schemas.TokenIn,
    handle: adapt(authService.refresh),
  },
  {
    method: "POST",
    path: "/auth/logout",
    status: 204,
    body: schemas.TokenIn,
    handle: adapt(authService.logout),
  },
  {
    method: "POST",
    path: "/auth/merchant-invitations/lookup",
    body: schemas.MerchantInviteLookupIn,
    handle: adapt(authService.lookup_invitation),
  },
  {
    method: "POST",
    path: "/auth/merchant-invitations/accept",
    body: schemas.MerchantInviteAcceptIn,
    handle: adapt(authService.accept_invitation),
  },
  { method: "GET", path: "/me", auth: "User", handle: adapt(authService.me) },
  {
    method: "POST",
    path: "/me/password",
    body: schemas.PasswordChangeIn,
    auth: "User",
    handle: adapt(authService.change_password),
  },
  {
    method: "GET",
    path: "/admin/organizations/{organization_id}/memberships",
    auth: "SuperAdmin",
    handle: adapt(membershipService.memberships),
  },
  {
    method: "POST",
    path: "/admin/organizations/{organization_id}/memberships",
    status: 201,
    body: schemas.MembershipIn,
    auth: "SuperAdmin",
    handle: adapt(membershipService.create_membership),
  },
  {
    method: "PATCH",
    path: "/admin/organizations/{organization_id}/memberships/{membership_id}",
    body: schemas.MembershipPatch,
    auth: "SuperAdmin",
    handle: adapt(membershipService.patch_membership),
  },
  {
    method: "DELETE",
    path: "/admin/organizations/{organization_id}/memberships/{membership_id}",
    status: 204,
    auth: "SuperAdmin",
    handle: adapt(membershipService.deactivate_membership),
  },
];
