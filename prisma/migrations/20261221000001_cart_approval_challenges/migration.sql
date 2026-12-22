-- CreateEnum
CREATE TYPE "CartApprovalPurpose" AS ENUM ('BUDGET_OVERRIDE', 'RESTAURANT_SWITCH');

-- CreateTable
CREATE TABLE "CartApprovalChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "cartVersion" INTEGER NOT NULL,
    "purpose" "CartApprovalPurpose" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "proposedOperationHash" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartApprovalChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CartApprovalChallenge_tokenHash_key" ON "CartApprovalChallenge"("tokenHash");

-- CreateIndex
CREATE INDEX "CartApprovalChallenge_userId_purpose_idx" ON "CartApprovalChallenge"("userId", "purpose");

-- CreateIndex
CREATE INDEX "CartApprovalChallenge_cartId_cartVersion_idx" ON "CartApprovalChallenge"("cartId", "cartVersion");

-- CreateIndex
CREATE INDEX "CartApprovalChallenge_expiresAt_idx" ON "CartApprovalChallenge"("expiresAt");

-- AddForeignKey
ALTER TABLE "CartApprovalChallenge" ADD CONSTRAINT "CartApprovalChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartApprovalChallenge" ADD CONSTRAINT "CartApprovalChallenge_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddCheckConstraint
ALTER TABLE "CartApprovalChallenge"
  ADD CONSTRAINT "cart_approval_cart_version_positive" CHECK ("cartVersion" >= 1);