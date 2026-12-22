import type { Prisma } from "@/generated/prisma/client";

/**
 * Shared Prisma interactive transaction options.
 * Default Prisma timeout (5000 ms) is too tight for cross-region serverless
 * round trips (e.g., local dev in India -> Neon aws-us-east-2 or cold wakes).
 */
export const INTERACTIVE_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 25_000,
} as const;

/**
 * Acquires the canonical per-user row lock on `Cart` first in write transactions
 * that touch orders, previews, confirmations, profile restrictions, or default
 * delivery addresses. Consistent lock ordering prevents race interleavings and
 * deadlocks: Cart -> User / Address -> OrderConfirmation / CartApprovalChallenge.
 */
export async function lockUserCart(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Cart" WHERE "userId" = ${userId} FOR UPDATE`;
}
