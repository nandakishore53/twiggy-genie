import type { UserDiet, UserType } from "@/generated/prisma/client";

export type TokenPurpose = "session" | "eval" | "api";
export type AuthMethod = "cookie" | "bearer";

/**
 * Explicit Prisma select projection for returning safe user info.
 * Never includes `passwordHash` or internal secrets.
 */
export const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  userType: true,
  isEvalUser: true,
  diet: true,
  allergens: true,
  defaultBudgetInr: true,
  city: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_ADDRESS_SELECT = {
  id: true,
  label: true,
  street: true,
  city: true,
  lat: true,
  lng: true,
  isDefault: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Combined safe user + default address projection used during auth resolution
 * to eliminate an extra cross-region DB round trip on discovery and cart requests.
 */
export const SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT = {
  ...SAFE_USER_SELECT,
  addresses: {
    where: { isDefault: true },
    take: 1,
    select: SAFE_ADDRESS_SELECT,
  },
} as const;

export interface SafeAddressSummary {
  id: string;
  label: string;
  street: string;
  city: string;
  lat: number;
  lng: number;
  isDefault: boolean;
  version: number;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string | null;
  userType: UserType;
  isEvalUser: boolean;
  diet: UserDiet;
  allergens: string[];
  defaultBudgetInr: number | null;
  city: string | null;
  createdAt: Date;
  updatedAt: Date;
  defaultAddress?: SafeAddressSummary | null;
}

export interface AuthContext {
  user: AuthenticatedUser;
  authMethod: AuthMethod;
  tokenPurpose: TokenPurpose;
  tokenId: string;
}

export interface VerifiedJwtClaims {
  sub: string;
  jti: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
  purpose: TokenPurpose;
}
