import { AppError } from "@/lib/api/errors";
import { getDb } from "@/lib/db/client";
import {
  JWT_AUDIENCE_BEARER,
  JWT_AUDIENCE_SESSION,
  verifyAuthJwt,
} from "@/lib/auth/jwt";
import {
  SESSION_COOKIE_NAME,
  extractCookieValue,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import {
  SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  type AuthContext,
  type AuthenticatedUser,
  type VerifiedJwtClaims,
} from "@/lib/auth/types";

function toAuthenticatedUser(row: {
  id: string;
  name: string;
  email: string | null;
  userType: AuthenticatedUser["userType"];
  isEvalUser: boolean;
  diet: AuthenticatedUser["diet"];
  allergens: string[];
  defaultBudgetInr: number | null;
  city: string | null;
  createdAt: Date;
  updatedAt: Date;
  addresses: Array<{
    id: string;
    label: string;
    street: string;
    city: string;
    lat: number;
    lng: number;
    isDefault: boolean;
    version: number;
  }>;
}): AuthenticatedUser {
  const { addresses, ...rest } = row;
  return {
    ...rest,
    defaultAddress: addresses[0] ?? null,
  };
}

function parseBearerHeader(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;

  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match || !match[1]) {
    throw new AppError("UNAUTHORIZED", "Malformed Authorization header.", 401);
  }
  return match[1];
}

/**
 * Resolves the authenticated principal from either:
 *   1. `Authorization: Bearer <token>` (API / eval / future MCP clients), OR
 *   2. `twiggy_session` HttpOnly cookie (browser web app).
 *
 * Rejects conflicting simultaneous credentials and enforces CSRF origin checks on
 * cookie-authenticated state-changing requests. Always reloads the current user
 * record from PostgreSQL instead of trusting profile data inside JWT claims.
 */
export async function requireAuth(request: Request): Promise<AuthContext> {
  const bearerToken = parseBearerHeader(request);
  const cookieToken = extractCookieValue(request, SESSION_COOKIE_NAME);

  if (!bearerToken && !cookieToken) {
    throw new AppError("UNAUTHORIZED", "Authentication is required.", 401);
  }

  let claims: VerifiedJwtClaims;
  let authMethod: "bearer" | "cookie";

  if (bearerToken && cookieToken) {
    // Reject ambiguous or conflicting credentials instead of silently picking one.
    let bearerClaims: VerifiedJwtClaims;
    let cookieClaims: VerifiedJwtClaims;
    try {
      bearerClaims = await verifyAuthJwt(bearerToken, {
        expectedAudience: JWT_AUDIENCE_BEARER,
        allowedPurposes: ["eval", "api"],
      });
      cookieClaims = await verifyAuthJwt(cookieToken, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      });
    } catch {
      throw new AppError("UNAUTHORIZED", "Invalid or expired credentials.", 401);
    }
    if (bearerClaims.sub !== cookieClaims.sub) {
      throw new AppError(
        "CONFLICTING_CREDENTIALS",
        "Conflicting authentication credentials were provided.",
        401,
      );
    }
    claims = bearerClaims;
    authMethod = "bearer";
  } else if (bearerToken) {
    try {
      claims = await verifyAuthJwt(bearerToken, {
        expectedAudience: JWT_AUDIENCE_BEARER,
        allowedPurposes: ["eval", "api"],
      });
    } catch {
      throw new AppError("UNAUTHORIZED", "Invalid or expired bearer token.", 401);
    }
    authMethod = "bearer";
  } else {
    verifyCsrfOrigin(request);
    try {
      claims = await verifyAuthJwt(cookieToken!, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      });
    } catch {
      throw new AppError("UNAUTHORIZED", "Invalid or expired session.", 401);
    }
    authMethod = "cookie";
  }

  const db = getDb();
  const row = await db.user.findUnique({
    where: { id: claims.sub },
    select: SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  });

  if (!row) {
    throw new AppError("UNAUTHORIZED", "Authenticated user not found.", 401);
  }

  return {
    user: toAuthenticatedUser(row),
    authMethod,
    tokenPurpose: claims.purpose,
    tokenId: claims.jti,
  };
}

/**
 * Convenience helper for endpoints that require strictly a Bearer token
 * (used by Phase 3 `/mcp` endpoint).
 */
export async function requireBearerAuth(request: Request): Promise<AuthContext> {
  const bearerToken = parseBearerHeader(request);
  if (!bearerToken) {
    throw new AppError("UNAUTHORIZED", "Bearer token is required.", 401);
  }

  let claims: VerifiedJwtClaims;
  try {
    claims = await verifyAuthJwt(bearerToken, {
      expectedAudience: JWT_AUDIENCE_BEARER,
      allowedPurposes: ["eval", "api"],
    });
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid or expired bearer token.", 401);
  }

  const db = getDb();
  const row = await db.user.findUnique({
    where: { id: claims.sub },
    select: SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  });

  if (!row) {
    throw new AppError("UNAUTHORIZED", "Authenticated user not found.", 401);
  }

  return {
    user: toAuthenticatedUser(row),
    authMethod: "bearer",
    tokenPurpose: claims.purpose,
    tokenId: claims.jti,
  };
}
