import crypto from "node:crypto";
import type { Prisma, CartApprovalPurpose } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import { getDb } from "@/lib/db/client";

/** Short expiration for single-use cart approval challenges (3 minutes). */
export const CART_APPROVAL_TTL_SECONDS = 180;

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export interface BudgetOverrideBinding {
  purpose: "BUDGET_OVERRIDE";
  userId: string;
  cartId: string;
  cartVersion: number;
  operationType: "add" | "set" | "replace";
  dishId: string;
  oldDishId: string | null;
  quantity: number;
  existingBudgetInr: number;
  proposedTotalInr: number;
  requestedBudgetInr: number;
  constraints: Record<string, unknown>;
}

export interface RestaurantSwitchBinding {
  purpose: "RESTAURANT_SWITCH";
  userId: string;
  cartId: string;
  cartVersion: number;
  operationType: "add" | "replace";
  currentRestaurantId: string;
  proposedRestaurantId: string;
  dishId: string;
  oldDishId: string | null;
  quantity: number;
}

export type CartApprovalBinding =
  | BudgetOverrideBinding
  | RestaurantSwitchBinding;

export function computeProposedOperationHash(
  binding: CartApprovalBinding,
): string {
  return crypto
    .createHash("sha256")
    .update(stableStringify(binding), "utf8")
    .digest("hex");
}

export interface IssuedApprovalChallenge {
  challenge_token: string;
  purpose: CartApprovalPurpose;
  expires_at: string;
  ttl_seconds: number;
  requires_explicit_user_approval: true;
  instruction: string;
  metadata: Record<string, unknown>;
}

/**
 * Issues a fresh cryptographically random single-use CartApprovalChallenge
 * OUTSIDE any rolled-back mutation transaction, storing only its SHA-256 hash.
 */
export async function issueCartApprovalChallenge(
  binding: CartApprovalBinding,
  extraMetadata: Record<string, unknown> = {},
): Promise<IssuedApprovalChallenge> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashOpaqueToken(rawToken);
  const proposedOperationHash = computeProposedOperationHash(binding);
  const expiresAt = new Date(Date.now() + CART_APPROVAL_TTL_SECONDS * 1000);

  const metadata = {
    ...extraMetadata,
    operation_type: binding.operationType,
    dish_id: binding.dishId,
    old_dish_id: binding.oldDishId,
    quantity: binding.quantity,
    ...(binding.purpose === "BUDGET_OVERRIDE"
      ? {
          existing_budget_inr: binding.existingBudgetInr,
          proposed_total_inr: binding.proposedTotalInr,
          requested_budget_inr: binding.requestedBudgetInr,
        }
      : {
          current_restaurant_id: binding.currentRestaurantId,
          proposed_restaurant_id: binding.proposedRestaurantId,
        }),
  };

  const db = getDb();
  await db.cartApprovalChallenge.create({
    data: {
      userId: binding.userId,
      cartId: binding.cartId,
      cartVersion: binding.cartVersion,
      purpose: binding.purpose,
      tokenHash,
      proposedOperationHash,
      metadata: metadata as Prisma.InputJsonValue,
      expiresAt,
    },
  });

  return {
    challenge_token: rawToken,
    purpose: binding.purpose,
    expires_at: expiresAt.toISOString(),
    ttl_seconds: CART_APPROVAL_TTL_SECONDS,
    requires_explicit_user_approval: true,
    instruction:
      binding.purpose === "BUDGET_OVERRIDE"
        ? "Present this temporary budget increase to the user and wait for explicit approval before re-submitting with budget_approval_token. This never modifies the user's permanent profile budget."
        : "Present both restaurants to the user and wait for explicit approval before re-submitting with switch_approval_token. The original cart remains preserved.",
    metadata,
  };
}

/**
 * Verifies and atomically consumes a single-use CartApprovalChallenge inside
 * the caller's Prisma transaction. Never allows cross-purpose, cross-user,
 * expired, invalidated, replayed, or operation-mismatched consumption.
 */
export async function consumeCartApprovalChallenge(
  tx: Prisma.TransactionClient,
  params: {
    rawToken: string;
    expectedBinding: CartApprovalBinding;
  },
): Promise<void> {
  if (!params.rawToken || params.rawToken.trim().length < 16) {
    throw new AppError(
      "APPROVAL_INVALID",
      "Invalid approval challenge token.",
      409,
    );
  }

  const now = new Date();
  const tokenHash = hashOpaqueToken(params.rawToken.trim());
  const expectedOpHash = computeProposedOperationHash(params.expectedBinding);

  const record = await tx.cartApprovalChallenge.findUnique({
    where: { tokenHash },
  });

  if (!record) {
    throw new AppError(
      "APPROVAL_INVALID",
      "Approval challenge not found or invalid.",
      409,
    );
  }

  if (record.purpose !== params.expectedBinding.purpose) {
    throw new AppError(
      "APPROVAL_PURPOSE_MISMATCH",
      "Approval challenge was issued for a different purpose and cannot be used here.",
      403,
    );
  }

  if (record.userId !== params.expectedBinding.userId) {
    throw new AppError(
      "APPROVAL_INVALID",
      "Approval challenge does not belong to the authenticated user.",
      403,
    );
  }

  if (record.consumedAt !== null) {
    throw new AppError(
      "APPROVAL_REUSED",
      "Approval challenge has already been used.",
      409,
    );
  }

  if (record.invalidatedAt !== null) {
    throw new AppError(
      "APPROVAL_INVALIDATED",
      "Approval challenge was invalidated by a cart or profile change.",
      409,
    );
  }

  if (record.expiresAt <= now) {
    throw new AppError(
      "APPROVAL_EXPIRED",
      "Approval challenge has expired. Please request a fresh confirmation.",
      409,
    );
  }

  if (
    record.cartId !== params.expectedBinding.cartId ||
    record.cartVersion !== params.expectedBinding.cartVersion
  ) {
    throw new AppError(
      "APPROVAL_INVALID",
      "Cart changed since this approval challenge was issued. Please request a fresh confirmation.",
      409,
    );
  }

  if (record.proposedOperationHash !== expectedOpHash) {
    throw new AppError(
      "APPROVAL_MISMATCH",
      "Approval challenge does not match the requested dish, quantity, budget, or restaurant.",
      409,
    );
  }

  // Atomic conditional consume prevents concurrent double-consumption races.
  const consumed = await tx.cartApprovalChallenge.updateMany({
    where: {
      id: record.id,
      userId: params.expectedBinding.userId,
      cartId: params.expectedBinding.cartId,
      cartVersion: params.expectedBinding.cartVersion,
      purpose: params.expectedBinding.purpose,
      proposedOperationHash: expectedOpHash,
      consumedAt: null,
      invalidatedAt: null,
      expiresAt: { gt: now },
    },
    data: {
      consumedAt: now,
    },
  });

  if (consumed.count !== 1) {
    throw new AppError(
      "APPROVAL_REUSED",
      "Approval challenge could not be consumed (already used, expired, or invalidated).",
      409,
    );
  }
}

export async function invalidateCartApprovalChallenges(
  tx: Prisma.TransactionClient,
  userId: string,
  cartId?: string,
  now: Date = new Date(),
): Promise<number> {
  const result = await tx.cartApprovalChallenge.updateMany({
    where: {
      userId,
      ...(cartId ? { cartId } : {}),
      consumedAt: null,
      invalidatedAt: null,
    },
    data: {
      invalidatedAt: now,
    },
  });
  return result.count;
}
