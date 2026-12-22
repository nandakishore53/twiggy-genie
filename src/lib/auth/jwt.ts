import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { getAuthEnv } from "@/lib/env";
import type { TokenPurpose, VerifiedJwtClaims } from "@/lib/auth/types";

export const JWT_ALGORITHM = "HS256" as const;
export const JWT_ISSUER = "twiggy-genie" as const;
export const JWT_AUDIENCE_SESSION = "twiggy-genie-web" as const;
export const JWT_AUDIENCE_BEARER = "twiggy-genie-api" as const;

export const SESSION_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const EVAL_TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const API_BEARER_TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const INTERNAL_MCP_TOKEN_TTL_SECONDS = 5 * 60; // 5 minutes (single agent turn)

function getSecretKey(): Uint8Array {
  const { JWT_SECRET } = getAuthEnv();
  return new TextEncoder().encode(JWT_SECRET);
}

async function signToken(params: {
  userId: string;
  audience: string;
  purpose: TokenPurpose;
  ttlSeconds: number;
}): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();

  // Never store diet, allergens, budget, email, or addresses in JWT claims.
  // Authoritative profile data is always loaded from PostgreSQL.
  return new SignJWT({ purpose: params.purpose })
    .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(params.audience)
    .setSubject(params.userId)
    .setJti(jti)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + params.ttlSeconds)
    .sign(getSecretKey());
}

export async function signSessionToken(userId: string): Promise<string> {
  return signToken({
    userId,
    audience: JWT_AUDIENCE_SESSION,
    purpose: "session",
    ttlSeconds: SESSION_TOKEN_TTL_SECONDS,
  });
}

export async function signEvalToken(userId: string): Promise<string> {
  return signToken({
    userId,
    audience: JWT_AUDIENCE_BEARER,
    purpose: "eval",
    ttlSeconds: EVAL_TOKEN_TTL_SECONDS,
  });
}

export async function signApiBearerToken(userId: string): Promise<string> {
  return signToken({
    userId,
    audience: JWT_AUDIENCE_BEARER,
    purpose: "api",
    ttlSeconds: API_BEARER_TOKEN_TTL_SECONDS,
  });
}

/**
 * Mints a short-lived (5-minute) internal bearer token scoped to the already
 * authenticated user so Genie's server-side MCP client can call `/mcp` without
 * creating a replacement eval identity or exposing credentials to the browser.
 */
export async function signInternalMcpToken(userId: string): Promise<string> {
  return signToken({
    userId,
    audience: JWT_AUDIENCE_BEARER,
    purpose: "api",
    ttlSeconds: INTERNAL_MCP_TOKEN_TTL_SECONDS,
  });
}

export interface VerifyJwtOptions {
  expectedAudience: string;
  allowedPurposes: readonly TokenPurpose[];
}

/**
 * Verifies HS256 JWT signature, issuer, audience, expiration, subject, jti, iat, and purpose.
 * Throws on any expired, malformed, tampered, or mismatched token.
 */
export async function verifyAuthJwt(
  token: string,
  options: VerifyJwtOptions,
): Promise<VerifiedJwtClaims> {
  if (!token || typeof token !== "string") {
    throw new Error("Missing token.");
  }

  const { payload } = await jwtVerify(token, getSecretKey(), {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: options.expectedAudience,
    clockTolerance: 0,
  });

  const sub = payload.sub;
  const jti = payload.jti;
  const iat = payload.iat;
  const exp = payload.exp;
  const iss = payload.iss;
  const aud = typeof payload.aud === "string" ? payload.aud : undefined;
  const purpose = payload.purpose;

  if (
    typeof sub !== "string" ||
    sub.trim().length === 0 ||
    typeof jti !== "string" ||
    jti.trim().length === 0 ||
    typeof iat !== "number" ||
    typeof exp !== "number" ||
    iss !== JWT_ISSUER ||
    aud !== options.expectedAudience ||
    typeof purpose !== "string" ||
    !options.allowedPurposes.includes(purpose as TokenPurpose)
  ) {
    throw new Error("Invalid token claims.");
  }

  return {
    sub,
    jti,
    iat,
    exp,
    iss,
    aud,
    purpose: purpose as TokenPurpose,
  };
}
