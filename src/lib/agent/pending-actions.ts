import type { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db/client";
import {
  decryptPendingSecret,
  encryptPendingSecret,
} from "@/lib/agent/crypto";
import type {
  PendingActionStatusValue,
  PendingActionTypeValue,
} from "@/lib/agent/conversation-types";

export interface StoredPendingActionRecord {
  id: string;
  userId: string;
  conversationId: string;
  actionType: PendingActionTypeValue;
  status: PendingActionStatusValue;
  cartId: string | null;
  cartVersion: number | null;
  originatingMessageId: string | null;
  approvalMessageId: string | null;
  proposedOperation: Record<string, unknown>;
  encryptedSecret: string;
  summary: string;
  expiresAt: Date;
}

/**
 * Supersedes any existing PENDING actions for a conversation and stores a new
 * AES-256-GCM encrypted pending action bound via AAD to `(userId, conversationId, actionType)`.
 */
export async function createPendingAction(params: {
  userId: string;
  conversationId: string;
  actionType: PendingActionTypeValue;
  cartId?: string | null;
  cartVersion?: number | null;
  originatingMessageId?: string | null;
  proposedOperation: Record<string, unknown>;
  secretPayload: Record<string, string>;
  summary: string;
  expiresAt: Date;
}) {
  const db = getDb();
  const encryptedSecret = encryptPendingSecret(params.secretPayload, {
    userId: params.userId,
    conversationId: params.conversationId,
    actionType: params.actionType,
  });

  // Invalidate prior pending actions in this conversation first.
  await db.pendingAction.updateMany({
    where: {
      userId: params.userId,
      conversationId: params.conversationId,
      status: "PENDING",
    },
    data: {
      status: "INVALIDATED",
      invalidatedAt: new Date(),
    },
  });

  return db.pendingAction.create({
    data: {
      userId: params.userId,
      conversationId: params.conversationId,
      actionType: params.actionType,
      status: "PENDING",
      cartId: params.cartId ?? null,
      cartVersion: params.cartVersion ?? null,
      originatingMessageId: params.originatingMessageId ?? null,
      proposedOperation: params.proposedOperation as Prisma.InputJsonValue,
      encryptedSecret,
      summary: params.summary,
      expiresAt: params.expiresAt,
    },
    select: {
      id: true,
      actionType: true,
      status: true,
      summary: true,
      expiresAt: true,
      cartId: true,
      cartVersion: true,
      originatingMessageId: true,
      proposedOperation: true,
    },
  });
}

export async function getActivePendingAction(
  userId: string,
  conversationId: string,
): Promise<StoredPendingActionRecord | null> {
  const db = getDb();
  const record = await db.pendingAction.findFirst({
    where: {
      userId,
      conversationId,
      status: "PENDING",
    },
    orderBy: { createdAt: "desc" },
  });
  return record as StoredPendingActionRecord | null;
}

/**
 * Atomically claims a PENDING action for execution using compare-and-set.
 * Prevents:
 *   - Simultaneous double approvals
 *   - Replaying the originating message or reusing a first-stage approval message
 *   - Expired actions
 *   - Cross-user or cross-conversation approval reuse
 */
export async function atomicClaimPendingAction(params: {
  id: string;
  userId: string;
  conversationId: string;
  approvalMessageId: string;
  now?: Date;
}): Promise<boolean> {
  const now = params.now ?? new Date();
  const db = getDb();

  const updated = await db.pendingAction.updateMany({
    where: {
      id: params.id,
      userId: params.userId,
      conversationId: params.conversationId,
      status: "PENDING",
      expiresAt: { gt: now },
      // Distinct-turn invariant: the approving user message can never be the
      // same message that originated this pending action stage.
      NOT: { originatingMessageId: params.approvalMessageId },
    },
    data: {
      status: "APPROVED",
      approvalMessageId: params.approvalMessageId,
    },
  });

  return updated.count === 1;
}

export async function finalizePendingAction(params: {
  id: string;
  status: "CONSUMED" | "DECLINED" | "INVALIDATED" | "EXPIRED" | "FAILED";
  now?: Date;
}): Promise<void> {
  const now = params.now ?? new Date();
  const db = getDb();
  await db.pendingAction.update({
    where: { id: params.id },
    data: {
      status: params.status,
      ...(params.status === "CONSUMED" ? { consumedAt: now } : {}),
      ...(params.status === "INVALIDATED" || params.status === "DECLINED"
        ? { invalidatedAt: now }
        : {}),
    },
  });
}

export async function invalidatePendingActionsForConversation(
  userId: string,
  conversationId: string,
  now: Date = new Date(),
): Promise<number> {
  const db = getDb();
  const res = await db.pendingAction.updateMany({
    where: {
      userId,
      conversationId,
      status: "PENDING",
    },
    data: {
      status: "INVALIDATED",
      invalidatedAt: now,
    },
  });
  return res.count;
}

export function revealPendingActionSecrets(
  action: StoredPendingActionRecord,
): Record<string, string> {
  return decryptPendingSecret(action.encryptedSecret, {
    userId: action.userId,
    conversationId: action.conversationId,
    actionType: action.actionType,
  });
}
