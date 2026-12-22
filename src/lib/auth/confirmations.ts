import type { Prisma } from "@/generated/prisma/client";

/**
 * Invalidates all unconsumed order confirmations AND pending cart approval
 * challenges for a user whenever their diet, allergens, budget, city, or
 * default delivery address changes.
 */
export async function invalidatePendingConfirmationsForUser(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const [confirmations] = await Promise.all([
    tx.orderConfirmation.updateMany({
      where: {
        userId,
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
    }),
    tx.cartApprovalChallenge.updateMany({
      where: {
        userId,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: {
        invalidatedAt: now,
      },
    }),
  ]);
  return confirmations.count;
}
