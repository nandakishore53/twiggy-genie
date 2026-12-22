-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserDiet" AS ENUM ('veg', 'jain', 'eggetarian', 'nonveg');

-- CreateEnum
CREATE TYPE "UserType" AS ENUM ('STANDARD', 'EVAL');

-- CreateEnum
CREATE TYPE "DishVegType" AS ENUM ('veg', 'egg', 'nonveg');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ConfirmationStage" AS ENUM ('PREVIEWED', 'HIGH_VALUE_CHALLENGE_ISSUED', 'HIGH_VALUE_CONFIRMED', 'CONSUMED', 'INVALIDATED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('SYSTEM', 'USER', 'ASSISTANT', 'TOOL');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT,
    "userType" "UserType" NOT NULL DEFAULT 'STANDARD',
    "isEvalUser" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "diet" "UserDiet" NOT NULL DEFAULT 'veg',
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "defaultBudgetInr" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Address" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'Home',
    "street" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Restaurant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "cuisine" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "openHours" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL,
    "priceBand" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Restaurant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dish" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vegType" "DishVegType" NOT NULL,
    "jainFriendly" BOOLEAN NOT NULL DEFAULT false,
    "spiceLevel" INTEGER NOT NULL,
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "priceInr" INTEGER NOT NULL,
    "prepMinutes" INTEGER NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Dish_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cart" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "restaurantId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "activeConstraints" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartItem" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "dishId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderConfirmation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cartId" TEXT,
    "cartVersion" INTEGER NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "cartSnapshotHash" TEXT NOT NULL,
    "cartSnapshot" JSONB NOT NULL,
    "subtotalInr" INTEGER NOT NULL,
    "deliveryFeeInr" INTEGER NOT NULL DEFAULT 0,
    "taxInr" INTEGER NOT NULL DEFAULT 0,
    "totalInr" INTEGER NOT NULL,
    "addressId" TEXT,
    "addressVersion" INTEGER,
    "addressSnapshot" JSONB NOT NULL,
    "constraintsSnapshot" JSONB NOT NULL,
    "stage" "ConfirmationStage" NOT NULL DEFAULT 'PREVIEWED',
    "requiresHighValueConfirm" BOOLEAN NOT NULL DEFAULT false,
    "highValueChallengeHash" TEXT,
    "highValueChallengeExpiresAt" TIMESTAMP(3),
    "highValueConfirmedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderConfirmation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "confirmationId" TEXT NOT NULL,
    "addressSnapshot" JSONB NOT NULL,
    "constraintsSnapshot" JSONB,
    "subtotalInr" INTEGER NOT NULL,
    "deliveryFeeInr" INTEGER NOT NULL DEFAULT 0,
    "taxInr" INTEGER NOT NULL DEFAULT 0,
    "totalInr" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PLACED',
    "etaMinutes" INTEGER NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "dishId" TEXT NOT NULL,
    "dishNameSnapshot" TEXT NOT NULL,
    "unitPriceInr" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "lineTotalInr" INTEGER NOT NULL,
    "vegTypeSnapshot" "DishVegType" NOT NULL,
    "jainFriendlySnapshot" BOOLEAN NOT NULL,
    "allergensSnapshot" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "spiceLevelSnapshot" INTEGER NOT NULL,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'New order chat',
    "activeConstraints" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "toolCalls" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvalRun" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "provider" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "totalIntents" INTEGER NOT NULL,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "violationCount" INTEGER NOT NULL DEFAULT 0,
    "avgToolCalls" DOUBLE PRECISION,
    "avgLatencyMs" DOUBLE PRECISION,
    "estimatedCostUsd" DOUBLE PRECISION,
    "results" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_userType_isEvalUser_idx" ON "User"("userType", "isEvalUser");

-- CreateIndex
CREATE INDEX "Address_userId_isDefault_idx" ON "Address"("userId", "isDefault");

-- CreateIndex
CREATE INDEX "Restaurant_city_isOpen_idx" ON "Restaurant"("city", "isOpen");

-- CreateIndex
CREATE INDEX "Restaurant_cuisine_idx" ON "Restaurant"("cuisine");

-- CreateIndex
CREATE INDEX "Restaurant_rating_idx" ON "Restaurant"("rating");

-- CreateIndex
CREATE INDEX "Dish_restaurantId_idx" ON "Dish"("restaurantId");

-- CreateIndex
CREATE INDEX "Dish_vegType_jainFriendly_idx" ON "Dish"("vegType", "jainFriendly");

-- CreateIndex
CREATE INDEX "Dish_priceInr_idx" ON "Dish"("priceInr");

-- CreateIndex
CREATE INDEX "Dish_spiceLevel_idx" ON "Dish"("spiceLevel");

-- CreateIndex
CREATE UNIQUE INDEX "Cart_userId_key" ON "Cart"("userId");

-- CreateIndex
CREATE INDEX "Cart_restaurantId_idx" ON "Cart"("restaurantId");

-- CreateIndex
CREATE INDEX "CartItem_dishId_idx" ON "CartItem"("dishId");

-- CreateIndex
CREATE UNIQUE INDEX "CartItem_cartId_dishId_key" ON "CartItem"("cartId", "dishId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderConfirmation_tokenHash_key" ON "OrderConfirmation"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "OrderConfirmation_highValueChallengeHash_key" ON "OrderConfirmation"("highValueChallengeHash");

-- CreateIndex
CREATE INDEX "OrderConfirmation_userId_stage_idx" ON "OrderConfirmation"("userId", "stage");

-- CreateIndex
CREATE INDEX "OrderConfirmation_cartId_cartVersion_idx" ON "OrderConfirmation"("cartId", "cartVersion");

-- CreateIndex
CREATE INDEX "OrderConfirmation_expiresAt_idx" ON "OrderConfirmation"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_orderNumber_key" ON "Order"("orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Order_confirmationId_key" ON "Order"("confirmationId");

-- CreateIndex
CREATE INDEX "Order_userId_placedAt_idx" ON "Order"("userId", "placedAt");

-- CreateIndex
CREATE INDEX "Order_restaurantId_idx" ON "Order"("restaurantId");

-- CreateIndex
CREATE INDEX "Order_status_idx" ON "Order"("status");

-- CreateIndex
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX "OrderItem_dishId_idx" ON "OrderItem"("dishId");

-- CreateIndex
CREATE INDEX "Conversation_userId_updatedAt_idx" ON "Conversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "EvalRun_startedAt_idx" ON "EvalRun"("startedAt");

-- CreateIndex
CREATE INDEX "EvalRun_modelId_idx" ON "EvalRun"("modelId");

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dish" ADD CONSTRAINT "Dish_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderConfirmation" ADD CONSTRAINT "OrderConfirmation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderConfirmation" ADD CONSTRAINT "OrderConfirmation_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderConfirmation" ADD CONSTRAINT "OrderConfirmation_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_confirmationId_fkey" FOREIGN KEY ("confirmationId") REFERENCES "OrderConfirmation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddCheckConstraints (non-destructive data integrity invariants)
ALTER TABLE "User"
  ADD CONSTRAINT "user_default_budget_positive" CHECK ("defaultBudgetInr" IS NULL OR "defaultBudgetInr" > 0);

ALTER TABLE "Address"
  ADD CONSTRAINT "address_lat_range" CHECK ("lat" BETWEEN -90 AND 90),
  ADD CONSTRAINT "address_lng_range" CHECK ("lng" BETWEEN -180 AND 180),
  ADD CONSTRAINT "address_version_positive" CHECK ("version" >= 1);

ALTER TABLE "Restaurant"
  ADD CONSTRAINT "restaurant_rating_range" CHECK ("rating" >= 0 AND "rating" <= 5),
  ADD CONSTRAINT "restaurant_price_band_range" CHECK ("priceBand" BETWEEN 1 AND 4),
  ADD CONSTRAINT "restaurant_lat_range" CHECK ("lat" BETWEEN -90 AND 90),
  ADD CONSTRAINT "restaurant_lng_range" CHECK ("lng" BETWEEN -180 AND 180);

ALTER TABLE "Dish"
  ADD CONSTRAINT "dish_spice_level_range" CHECK ("spiceLevel" BETWEEN 0 AND 5),
  ADD CONSTRAINT "dish_price_positive" CHECK ("priceInr" > 0),
  ADD CONSTRAINT "dish_prep_positive" CHECK ("prepMinutes" > 0),
  ADD CONSTRAINT "dish_rating_range" CHECK ("rating" >= 0 AND "rating" <= 5),
  ADD CONSTRAINT "dish_jain_must_be_veg" CHECK (NOT "jainFriendly" OR "vegType" = 'veg');

ALTER TABLE "Cart"
  ADD CONSTRAINT "cart_version_positive" CHECK ("version" >= 1);

ALTER TABLE "CartItem"
  ADD CONSTRAINT "cart_item_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "OrderConfirmation"
  ADD CONSTRAINT "order_confirmation_cart_version_positive" CHECK ("cartVersion" >= 1),
  ADD CONSTRAINT "order_confirmation_totals_nonnegative" CHECK (
    "subtotalInr" >= 0 AND "deliveryFeeInr" >= 0 AND "taxInr" >= 0 AND "totalInr" >= 0
  );

ALTER TABLE "Order"
  ADD CONSTRAINT "order_totals_nonnegative" CHECK (
    "subtotalInr" >= 0 AND "deliveryFeeInr" >= 0 AND "taxInr" >= 0 AND "totalInr" >= 0
  ),
  ADD CONSTRAINT "order_eta_positive" CHECK ("etaMinutes" > 0);

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "order_item_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "order_item_unit_price_positive" CHECK ("unitPriceInr" > 0),
  ADD CONSTRAINT "order_item_line_total_nonnegative" CHECK ("lineTotalInr" >= 0),
  ADD CONSTRAINT "order_item_spice_level_range" CHECK ("spiceLevelSnapshot" BETWEEN 0 AND 5);

ALTER TABLE "EvalRun"
  ADD CONSTRAINT "eval_run_counts_nonnegative" CHECK (
    "totalIntents" >= 0 AND "successCount" >= 0 AND "violationCount" >= 0
  );
