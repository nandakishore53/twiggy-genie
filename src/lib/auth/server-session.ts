import { cookies } from "next/headers";
import { JWT_AUDIENCE_SESSION, verifyAuthJwt } from "@/lib/auth/jwt";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import {
  SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  type AuthenticatedUser,
} from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";

/**
 * Loads the current authenticated browser session directly from PostgreSQL.
 * Returns null if unauthenticated, expired, tampered, or missing in DB.
 * Never trusts client-supplied IDs or caches personalized data across users.
 */
export async function getServerSessionUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  let sub: string;
  try {
    const claims = await verifyAuthJwt(token, {
      expectedAudience: JWT_AUDIENCE_SESSION,
      allowedPurposes: ["session"],
    });
    sub = claims.sub;
  } catch {
    return null;
  }

  const db = getDb();
  const row = await db.user.findUnique({
    where: { id: sub },
    select: SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  });
  if (!row) return null;

  const { addresses, ...rest } = row;
  return {
    ...rest,
    defaultAddress: addresses[0] ?? null,
  };
}

/**
 * A standard user profile is considered onboarding-complete only once they
 * have chosen a delivery city and saved a default delivery address.
 */
export function isProfileOnboardingComplete(user: AuthenticatedUser): boolean {
  return Boolean(user.city && user.defaultAddress);
}
