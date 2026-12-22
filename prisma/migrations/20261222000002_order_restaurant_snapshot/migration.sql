-- Additive migration: preserve immutable restaurant name snapshot on historical orders.
ALTER TABLE "Order"
  ADD COLUMN "restaurantNameSnapshot" TEXT NOT NULL DEFAULT '';
