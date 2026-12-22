-- Phase 4A additive migration: agent conversation state, memory, message idempotency,
-- and encrypted server-side PendingAction storage.

CREATE TYPE "AgentState" AS ENUM (
  'IDLE',
  'AWAITING_CLARIFICATION',
  'BROWSING',
  'CART_ACTIVE',
  'AWAITING_BUDGET_APPROVAL',
  'AWAITING_RESTAURANT_SWITCH',
  'AWAITING_ORDER_CONFIRMATION',
  'AWAITING_HIGH_VALUE_CONFIRMATION',
  'ORDER_PLACED',
  'ORDER_CANCELLED'
);

CREATE TYPE "PendingActionType" AS ENUM (
  'BUDGET_OVERRIDE',
  'RESTAURANT_SWITCH',
  'ORDER_CONFIRMATION',
  'HIGH_VALUE_CONFIRMATION'
);

CREATE TYPE "PendingActionStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'DECLINED',
  'CONSUMED',
  'INVALIDATED',
  'EXPIRED',
  'FAILED'
);

ALTER TABLE "Conversation"
  ADD COLUMN "state" "AgentState" NOT NULL DEFAULT 'IDLE',
  ADD COLUMN "memory" JSONB,
  ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Conversation_userId_archivedAt_idx" ON "Conversation"("userId", "archivedAt");

ALTER TABLE "Message"
  ADD COLUMN "clientMessageId" TEXT;

CREATE UNIQUE INDEX "Message_conversationId_clientMessageId_key"
  ON "Message"("conversationId", "clientMessageId");

CREATE TABLE "PendingAction" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "actionType" "PendingActionType" NOT NULL,
  "status" "PendingActionStatus" NOT NULL DEFAULT 'PENDING',
  "cartId" TEXT,
  "cartVersion" INTEGER,
  "originatingMessageId" TEXT,
  "approvalMessageId" TEXT,
  "proposedOperation" JSONB NOT NULL,
  "encryptedSecret" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PendingAction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PendingAction_userId_status_idx" ON "PendingAction"("userId", "status");
CREATE INDEX "PendingAction_conversationId_status_idx" ON "PendingAction"("conversationId", "status");
CREATE INDEX "PendingAction_cartId_cartVersion_idx" ON "PendingAction"("cartId", "cartVersion");
CREATE INDEX "PendingAction_expiresAt_idx" ON "PendingAction"("expiresAt");

ALTER TABLE "PendingAction"
  ADD CONSTRAINT "PendingAction_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PendingAction"
  ADD CONSTRAINT "PendingAction_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PendingAction"
  ADD CONSTRAINT "pending_action_cart_version_positive"
  CHECK ("cartVersion" IS NULL OR "cartVersion" >= 1);
