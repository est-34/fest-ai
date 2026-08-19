import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { errors, jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../shared/domain/errors.mjs";
import { settings } from "./config.mjs";

const derive = promisify(scrypt);
const encode = (bytes) =>
  bytes.toString("base64").replaceAll("+", "-").replaceAll("/", "_");

export const hash_token = (token) =>
  createHash("sha256").update(token).digest("hex");

export const random_token = (prefix) =>
  `${prefix}_${randomBytes(32).toString("base64url")}`;

export const random_hex = (bytes) => randomBytes(bytes).toString("hex");

export const random_uuid = () => crypto.randomUUID();

export const DUMMY_PASSWORD_HASH = [
  "scrypt",
  16384,
  8,
  1,
  encode(randomBytes(16)),
  encode(randomBytes(64)),
].join("$");

export async function hash_password(password) {
  const salt = randomBytes(16);
  return [
    "scrypt",
    16384,
    8,
    1,
    encode(salt),
    encode(await derive(password, salt, 64)),
  ].join("$");
}

export async function verify_password(password, encoded) {
  const [algorithm, n, r, p, salt, expected] = encoded.split("$");
  if (
    algorithm !== "scrypt" ||
    n !== "16384" ||
    r !== "8" ||
    p !== "1" ||
    !salt ||
    !expected
  )
    return false;
  const digest = await derive(password, Buffer.from(salt, "base64url"), 64);
  const bytes = Buffer.from(expected, "base64url");
  return bytes.length === digest.length && timingSafeEqual(bytes, digest);
}

export function access_token(id, membershipId) {
  return new SignJWT({ type: "access", membershipId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(id)
    .setIssuer("festival-dx")
    .setIssuedAt()
    .setExpirationTime(
      Math.floor(Date.now() / 1000) + 60 * settings.access_token_minutes,
    )
    .sign(Buffer.from(settings.jwt_secret));
}

export async function verify(token) {
  const secret = Buffer.from(settings.jwt_secret);
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: "festival-dx",
      requiredClaims: ["exp", "sub", "membershipId"],
    });
    if (payload.type !== "access") throw unauthorized();
    return payload;
  } catch (error) {
    if (error instanceof errors.JWTExpired)
      throw unauthorized("TOKEN_EXPIRED", "운영자 토큰이 만료되었습니다.");
    throw unauthorized();
  }
}
