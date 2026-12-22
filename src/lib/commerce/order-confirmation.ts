import crypto from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { hashOpaqueToken } from "@/lib/commerce/cart-approvals";

/**
 * Generates a cryptographically strong opaque confirmation token (>= 32 random bytes).
 * Never log raw tokens; persist only their SHA-256 hash.
 */
export function generateOpaqueConfirmationToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return {
    rawToken,
    tokenHash: hashOpaqueToken(rawToken),
  };
}

export async function invalidatePreviousOrderPreviews(
  tx: Prisma.TransactionClient,
  userId: string,
  cartId: string,
  now: Date = new Date(),
): Promise<number> {
  const result = await tx.orderConfirmation.updateMany({
    where: {
      userId,
      cartId,
      consumedAt: null,
      invalidatedAt: null,
      stage: {
        in: [
          "PREVIEWED",
          "HIGH_VALUE_CHALLENGE_ISSUED",
          "HIGH_VALUE_CONFIRMED",
        ],
      },
    },
    data: {
      stage: "INVALIDATED",
      invalidatedAt: now,
    },
  });
  return result.count;
}
