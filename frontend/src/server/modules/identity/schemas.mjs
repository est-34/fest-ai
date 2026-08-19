import { z } from "zod";
import { model } from "../../shared/application/schemas.mjs";

export const LoginIn = model({
  email: z.email(),
  password: z.string().min(8),
});

export const TokenIn = model({
  refresh_token: z.string().regex(/^rt_/),
});

export const PasswordChangeIn = model({
  current_password: z.string().min(8),
  new_password: z.string().min(8).max(200),
}).refine(
  (v) => v.new_password !== v.current_password,
  "새 비밀번호는 현재 비밀번호와 달라야 합니다.",
);

export const MerchantInviteLookupIn = model({
  token: z.string().regex(/^mi_/),
});

export const MerchantInviteAcceptIn = model({
  token: z.string().regex(/^mi_/),
  password: z.string().min(8).max(200).nullable().default(null),
  name: z.string().min(1).max(100).nullable().default(null),
});

export const MembershipIn = model({
  email: z.email(),
  name: z.string(),
  password: z.string().min(8),
  role: z.enum([
    "SUPER_ADMIN",
    "FESTIVAL_MANAGER",
    "FIELD_OPERATOR",
    "MERCHANT",
    "REVIEWER",
  ]),
  festival_scope: z.array(z.string()).default([]),
});

export const MembershipPatch = model({
  role: z
    .enum([
      "SUPER_ADMIN",
      "FESTIVAL_MANAGER",
      "FIELD_OPERATOR",
      "MERCHANT",
      "REVIEWER",
    ])
    .nullable()
    .default(null),
  festival_scope: z.array(z.string()).nullable().default(null),
  status: z.enum(["ACTIVE", "INACTIVE"]).nullable().default(null),
});
