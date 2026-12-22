import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import type { AuthenticatedUser } from "@/lib/auth/types";
import type { SupportedCity } from "@/lib/config/constants";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS } from "@/lib/db/tx";
import { computeRouteMetrics } from "@/lib/geo/eta";
import {
  type CartApprovalBinding,
  consumeCartApprovalChallenge,
  invalidateCartApprovalChallenges,
  issueCartApprovalChallenge,
} from "@/lib/commerce/cart-approvals";
import {
  assertSafeQuantity,
  calculateCartEta,
  calculateCartTotals,
} from "@/lib/commerce/cart-calculator";
import {
  type CartConstraintsInput,
  mergeCartConstraints,
  parseStoredCartConstraints,
} from "@/lib/commerce/cart-constraints";
import type {
  CartDTO,
  CartItemDTO,
  CartResponse,
  CartRestaurantDTO,
} from "@/lib/commerce/cart-types";
import { resolveLocationContext } from "@/lib/commerce/location";
import {
  assertDishAllowedForCart,
  assertProposedCartEtaAndBudget,
  evaluateExistingCartHealth,
  resolveEffectiveCartPolicy,
} from "@/lib/guardrails/cart-guardrails";
import type {
  AddToCartInput,
  ReplaceCartItemInput,
} from "@/lib/validation/cart";

const MAX_OPTIMISTIC_RETRIES = 3;

const DISH_WITH_RESTAURANT_SELECT = {
  id: true,
  restaurantId: true,
  name: true,
  vegType: true,
  jainFriendly: true,
  spiceLevel: true,
  allergens: true,
  priceInr: true,
  prepMinutes: true,
  rating: true,
  restaurant: {
    select: {
      id: true,
      name: true,
      city: true,
      cuisine: true,
      lat: true,
      lng: true,
      rating: true,
      isOpen: true,
      openHours: true,
      priceBand: true,
    },
  },
} as const;

const CART_INCLUDE = {
  restaurant: {
    select: {
      id: true,
      name: true,
      city: true,
      cuisine: true,
      lat: true,
      lng: true,
      rating: true,
      isOpen: true,
      openHours: true,
      priceBand: true,
    },
  },
  items: {
    include: {
      dish: {
        select: {
          id: true,
          restaurantId: true,
          name: true,
          vegType: true,
          jainFriendly: true,
          spiceLevel: true,
          allergens: true,
          priceInr: true,
          prepMinutes: true,
          rating: true,
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { dishId: "asc" }],
  },
} satisfies Prisma.CartInclude;

type HydratedCart = Prisma.CartGetPayload<{ include: typeof CART_INCLUDE }>;

type TxChallengeRequest = {
  __challengeNeeded: true;
  errorCode: "BUDGET_EXCEEDED" | "MIXED_RESTAURANT_CART";
  httpStatus: 422 | 409;
  message: string;
  binding: CartApprovalBinding;
  details: Record<string, unknown>;
};

function isTxChallengeRequest(value: unknown): value is TxChallengeRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "__challengeNeeded" in value &&
    (value as { __challengeNeeded: boolean }).__challengeNeeded === true
  );
}

async function throwWithIssuedChallenge(
  req: TxChallengeRequest,
): Promise<never> {
  const challenge = await issueCartApprovalChallenge(req.binding, req.details);
  throw new AppError(req.errorCode, req.message, req.httpStatus, {
    ...req.details,
    approval_challenge: challenge,
  });
}

/**
 * Invalidates all unconsumed order confirmations bound to a cart.
 */
export async function invalidateCartConfirmations(
  tx: Prisma.TransactionClient,
  userId: string,
  cartId?: string,
  now: Date = new Date(),
): Promise<number> {
  if (!cartId) {
    return invalidatePendingConfirmationsForUser(tx, userId, now);
  }
  const [confirmations] = await Promise.all([
    tx.orderConfirmation.updateMany({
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
    }),
    invalidateCartApprovalChallenges(tx, userId, cartId, now),
  ]);
  return confirmations.count;
}

async function ensureCartRecord(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<HydratedCart> {
  const existing = await tx.cart.findUnique({
    where: { userId },
    include: CART_INCLUDE,
  });
  if (existing) return existing;

  return tx.cart.create({
    data: { userId },
    include: CART_INCLUDE,
  });
}

function assertExpectedVersion(
  actualVersion: number,
  expectedVersion?: number,
): void {
  if (expectedVersion !== undefined && actualVersion !== expectedVersion) {
    throw new AppError(
      "CART_VERSION_CONFLICT",
      `Cart version mismatch: expected ${expectedVersion}, current is ${actualVersion}. Please refresh the cart and retry.`,
      409,
      { expected_version: expectedVersion, current_version: actualVersion },
    );
  }
}

async function buildCartDTO(
  cart: HydratedCart,
  user: AuthenticatedUser,
): Promise<CartDTO> {
  const location = await resolveLocationContext({
    user,
    requestedCity: cart.restaurant?.city as SupportedCity | undefined,
  });

  const constraints = parseStoredCartConstraints(cart.activeConstraints);
  const policy = resolveEffectiveCartPolicy(user, constraints);

  const restaurant = cart.restaurant;
  const route = restaurant
    ? computeRouteMetrics(
        { lat: location.lat, lng: location.lng },
        { lat: restaurant.lat, lng: restaurant.lng },
      )
    : null;

  const calculableLines = cart.items.map((item) => ({
    unitPriceInr: item.dish.priceInr,
    quantity: item.quantity,
    prepMinutes: item.dish.prepMinutes,
  }));

  const totals = calculateCartTotals(calculableLines);
  const etaMinutes =
    route && calculableLines.length > 0
      ? calculateCartEta(calculableLines, route.rawDistanceKm)
      : null;

  const health = evaluateExistingCartHealth({
    items: cart.items.map((i) => ({ dish: i.dish, quantity: i.quantity })),
    restaurant,
    policy,
    totalInr: totals.totalInr,
    etaMinutes,
    location,
    requiresHighValueConfirmation: totals.requiresHighValueConfirmation,
  });

  const restaurantDto: CartRestaurantDTO | null =
    restaurant && route
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          rating: restaurant.rating,
          is_open: restaurant.isOpen,
          open_hours: restaurant.openHours,
          price_band: restaurant.priceBand,
          distance_km: route.displayDistanceKm,
          travel_minutes: route.travelMinutes,
          approximate_location: location.approximate_location,
        }
      : null;

  const itemsDto: CartItemDTO[] = cart.items.map((item) => {
    const elig = health.itemEligibility.get(item.dish.id);
    return {
      dish_id: item.dish.id,
      dish_name: item.dish.name,
      restaurant_id: item.dish.restaurantId,
      quantity: item.quantity,
      unit_price_inr: item.dish.priceInr,
      line_total_inr: item.dish.priceInr * item.quantity,
      veg_type: item.dish.vegType,
      jain_friendly: item.dish.jainFriendly,
      allergens: item.dish.allergens,
      spice_level: item.dish.spiceLevel,
      prep_minutes: item.dish.prepMinutes,
      rating: item.dish.rating,
      eligible: elig?.eligible ?? true,
      allergen_note: elig?.allergenNote ?? "No allergen exclusions active.",
      eligibility_reasons: elig?.reasons ?? [],
    };
  });

  return {
    id: cart.id,
    version: cart.version,
    restaurant: restaurantDto,
    items: itemsDto,
    item_count: totals.itemCount,
    subtotal_inr: totals.subtotalInr,
    delivery_fee_inr: totals.deliveryFeeInr,
    tax_inr: totals.taxInr,
    total_inr: totals.totalInr,
    estimated_eta_minutes: etaMinutes,
    budget_inr: policy.maxBudgetInr,
    remaining_budget_inr:
      policy.maxBudgetInr !== null ? policy.maxBudgetInr - totals.totalInr : null,
    requires_high_value_confirmation: totals.requiresHighValueConfirmation,
    checkout_eligible: health.checkoutEligible,
    active_constraints: constraints,
    violations: health.violations,
    warnings: health.warnings,
  };
}

async function withCartMutationRetry<T>(
  operation: () => Promise<T>,
  allowRetry: boolean,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      attempt += 1;
      const isRetryableConflict =
        err instanceof AppError && err.code === "CART_VERSION_CONFLICT";
      const isPrismaSerialization =
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === "P2034" || err.code === "P2002");

      if (
        allowRetry &&
        attempt < MAX_OPTIMISTIC_RETRIES &&
        (isRetryableConflict || isPrismaSerialization)
      ) {
        continue;
      }
      throw err;
    }
  }
}

async function bumpCartVersionOrThrow(
  tx: Prisma.TransactionClient,
  cartId: string,
  expectedVersion: number,
  data: {
    restaurantId?: string | null;
    activeConstraints?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  },
): Promise<void> {
  const updated = await tx.cart.updateMany({
    where: {
      id: cartId,
      version: expectedVersion,
    },
    data: {
      version: { increment: 1 },
      ...data,
    },
  });

  if (updated.count !== 1) {
    throw new AppError(
      "CART_VERSION_CONFLICT",
      "Cart was modified concurrently. Please retry.",
      409,
    );
  }
}

export async function getCart(user: AuthenticatedUser): Promise<CartResponse> {
  const db = getDb();
  let cart = await db.cart.findUnique({
    where: { userId: user.id },
    include: CART_INCLUDE,
  });

  if (!cart) {
    cart = await db.cart.create({
      data: { userId: user.id },
      include: CART_INCLUDE,
    });
  }

  return { cart: await buildCartDTO(cart, user) };
}

export async function addItem(
  user: AuthenticatedUser,
  params: {
    dishId: string;
    quantity: number;
    expectedVersion?: number;
    budgetApprovalToken?: string;
    switchApprovalToken?: string;
    constraints?: CartConstraintsInput;
  },
): Promise<CartResponse> {
  assertSafeQuantity(params.quantity, false);

  const location = await resolveLocationContext({ user });
  const db = getDb();

  const txResult = await withCartMutationRetry(
    async () =>
      db.$transaction(async (tx): Promise<HydratedCart | TxChallengeRequest> => {
        const cart = await ensureCartRecord(tx, user.id);
        assertExpectedVersion(cart.version, params.expectedVersion);

        const targetDish = await tx.dish.findUnique({
          where: { id: params.dishId },
          select: DISH_WITH_RESTAURANT_SELECT,
        });
        if (!targetDish) {
          throw new AppError(
            "DISH_NOT_FOUND",
            `Dish '${params.dishId}' not found.`,
            404,
            { dish_id: params.dishId },
          );
        }

        const existingConstraints = parseStoredCartConstraints(
          cart.activeConstraints,
        );
        const mergedConstraints = mergeCartConstraints({
          existing: existingConstraints,
          incoming: params.constraints,
          currentCartVersion: cart.version,
        });
        const policy = resolveEffectiveCartPolicy(user, mergedConstraints);

        // 1. Validate restaurant open, city, diet, allergens, spice BEFORE mutating.
        assertDishAllowedForCart({
          dish: targetDish,
          restaurant: targetDish.restaurant,
          policy,
          deliveryCity: location.city,
        });

        // 2. Enforce single-restaurant rule via server-issued challenge token.
        const isSwitchingRestaurant =
          cart.restaurantId !== null &&
          cart.items.length > 0 &&
          cart.restaurantId !== targetDish.restaurantId;

        if (isSwitchingRestaurant) {
          const switchBinding: CartApprovalBinding = {
            purpose: "RESTAURANT_SWITCH",
            userId: user.id,
            cartId: cart.id,
            cartVersion: cart.version,
            operationType: "add",
            currentRestaurantId: cart.restaurantId!,
            proposedRestaurantId: targetDish.restaurantId,
            dishId: targetDish.id,
            oldDishId: null,
            quantity: params.quantity,
          };

          if (!params.switchApprovalToken) {
            return {
              __challengeNeeded: true,
              errorCode: "MIXED_RESTAURANT_CART",
              httpStatus: 409,
              message: `Your cart currently contains items from '${cart.restaurant?.name ?? cart.restaurantId}'. Switching to '${targetDish.restaurant.name}' requires explicit approval.`,
              binding: switchBinding,
              details: {
                current_restaurant: cart.restaurant
                  ? { id: cart.restaurant.id, name: cart.restaurant.name }
                  : { id: cart.restaurantId },
                proposed_restaurant: {
                  id: targetDish.restaurant.id,
                  name: targetDish.restaurant.name,
                },
                cart_version: cart.version,
                requires_switch_approval: true,
              },
            };
          }

          await consumeCartApprovalChallenge(tx, {
            rawToken: params.switchApprovalToken,
            expectedBinding: switchBinding,
          });
        }

        // 3. Build proposed cart lines and check ETA & budget.
        const baseLines = isSwitchingRestaurant
          ? []
          : cart.items.map((item) => ({
              dishId: item.dishId,
              unitPriceInr: item.dish.priceInr,
              quantity: item.quantity,
              prepMinutes: item.dish.prepMinutes,
            }));

        const existingLine = baseLines.find((l) => l.dishId === targetDish.id);
        const nextQuantity = (existingLine?.quantity ?? 0) + params.quantity;
        assertSafeQuantity(nextQuantity, false);

        const proposedLines = existingLine
          ? baseLines.map((l) =>
              l.dishId === targetDish.id ? { ...l, quantity: nextQuantity } : l,
            )
          : [
              ...baseLines,
              {
                dishId: targetDish.id,
                unitPriceInr: targetDish.priceInr,
                quantity: nextQuantity,
                prepMinutes: targetDish.prepMinutes,
              },
            ];

        const route = computeRouteMetrics(
          { lat: location.lat, lng: location.lng },
          { lat: targetDish.restaurant.lat, lng: targetDish.restaurant.lng },
        );
        const proposedTotals = calculateCartTotals(proposedLines);
        const proposedEta = calculateCartEta(proposedLines, route.rawDistanceKm);

        // Enforce ETA first (budget override can never override ETA).
        assertProposedCartEtaAndBudget({
          proposedTotalInr: proposedTotals.totalInr,
          proposedEtaMinutes: proposedEta,
          policy: { ...policy, maxBudgetInr: null },
        });

        let finalConstraints = mergedConstraints;
        const needsBudgetOverride =
          policy.maxBudgetInr !== null &&
          proposedTotals.totalInr > policy.maxBudgetInr;

        if (needsBudgetOverride || params.budgetApprovalToken) {
          const budgetBinding: CartApprovalBinding = {
            purpose: "BUDGET_OVERRIDE",
            userId: user.id,
            cartId: cart.id,
            cartVersion: cart.version,
            operationType: "add",
            dishId: targetDish.id,
            oldDishId: null,
            quantity: params.quantity,
            existingBudgetInr: policy.maxBudgetInr ?? 0,
            proposedTotalInr: proposedTotals.totalInr,
            requestedBudgetInr: proposedTotals.totalInr,
            constraints: mergedConstraints as Record<string, unknown>,
          };

          if (needsBudgetOverride && !params.budgetApprovalToken) {
            const exceededBy = proposedTotals.totalInr - policy.maxBudgetInr!;
            return {
              __challengeNeeded: true,
              errorCode: "BUDGET_EXCEEDED",
              httpStatus: 422,
              message: `Proposed cart total (₹${proposedTotals.totalInr}) exceeds your active budget (₹${policy.maxBudgetInr}) by ₹${exceededBy}.`,
              binding: budgetBinding,
              details: {
                current_budget_inr: policy.maxBudgetInr,
                budget_inr: policy.maxBudgetInr,
                proposed_total_inr: proposedTotals.totalInr,
                exceeded_by_inr: exceededBy,
                can_request_override: true,
              },
            };
          }

          await consumeCartApprovalChallenge(tx, {
            rawToken: params.budgetApprovalToken!,
            expectedBinding: budgetBinding,
          });

          if (needsBudgetOverride) {
            finalConstraints = {
              ...mergedConstraints,
              budgetOverrideApprovedTotalInr: proposedTotals.totalInr,
              budgetOverrideCartVersion: cart.version + 1,
            };
          }
        }

        // 4. Atomically bump version and commit.
        await bumpCartVersionOrThrow(tx, cart.id, cart.version, {
          restaurantId: targetDish.restaurantId,
          activeConstraints: finalConstraints as Prisma.InputJsonValue,
        });

        if (isSwitchingRestaurant) {
          await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        }

        await tx.cartItem.upsert({
          where: {
            cartId_dishId: { cartId: cart.id, dishId: targetDish.id },
          },
          create: {
            cartId: cart.id,
            dishId: targetDish.id,
            quantity: nextQuantity,
          },
          update: {
            quantity: nextQuantity,
          },
        });

        await invalidateCartConfirmations(tx, user.id, cart.id);

        return tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          include: CART_INCLUDE,
        });
      }, INTERACTIVE_TX_OPTIONS),
    params.expectedVersion === undefined &&
      !params.budgetApprovalToken &&
      !params.switchApprovalToken,
  );

  if (isTxChallengeRequest(txResult)) {
    return throwWithIssuedChallenge(txResult);
  }

  return { cart: await buildCartDTO(txResult, user) };
}

export async function incrementQuantity(
  user: AuthenticatedUser,
  dishId: string,
  delta: number,
  expectedVersion?: number,
) {
  return addItem(user, { dishId, quantity: delta, expectedVersion });
}

export async function setQuantity(
  user: AuthenticatedUser,
  params: {
    dishId: string;
    quantity: number;
    expectedVersion?: number;
    budgetApprovalToken?: string;
    constraints?: CartConstraintsInput;
  },
): Promise<CartResponse> {
  assertSafeQuantity(params.quantity, true);

  if (params.quantity === 0) {
    return removeItem(user, params.dishId, params.expectedVersion);
  }

  const location = await resolveLocationContext({ user });
  const db = getDb();

  const txResult = await withCartMutationRetry(
    async () =>
      db.$transaction(async (tx): Promise<HydratedCart | TxChallengeRequest> => {
        const cart = await ensureCartRecord(tx, user.id);
        assertExpectedVersion(cart.version, params.expectedVersion);

        const existingItem = cart.items.find((i) => i.dishId === params.dishId);
        if (!existingItem || !cart.restaurant) {
          throw new AppError(
            "CART_ITEM_NOT_FOUND",
            `Dish '${params.dishId}' is not in your cart.`,
            404,
            { dish_id: params.dishId },
          );
        }

        const isReducing = params.quantity < existingItem.quantity;

        const existingConstraints = parseStoredCartConstraints(
          cart.activeConstraints,
        );
        const mergedConstraints = mergeCartConstraints({
          existing: existingConstraints,
          incoming: params.constraints,
          currentCartVersion: cart.version,
        });
        const policy = resolveEffectiveCartPolicy(user, mergedConstraints);
        let finalConstraints = mergedConstraints;

        if (!isReducing) {
          assertDishAllowedForCart({
            dish: existingItem.dish,
            restaurant: cart.restaurant,
            policy,
            deliveryCity: location.city,
          });

          const proposedLines = cart.items.map((item) => ({
            unitPriceInr: item.dish.priceInr,
            quantity:
              item.dishId === existingItem.dishId
                ? params.quantity
                : item.quantity,
            prepMinutes: item.dish.prepMinutes,
          }));

          const route = computeRouteMetrics(
            { lat: location.lat, lng: location.lng },
            { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
          );
          const proposedTotals = calculateCartTotals(proposedLines);
          const proposedEta = calculateCartEta(
            proposedLines,
            route.rawDistanceKm,
          );

          assertProposedCartEtaAndBudget({
            proposedTotalInr: proposedTotals.totalInr,
            proposedEtaMinutes: proposedEta,
            policy: { ...policy, maxBudgetInr: null },
          });

          const needsBudgetOverride =
            policy.maxBudgetInr !== null &&
            proposedTotals.totalInr > policy.maxBudgetInr;

          if (needsBudgetOverride || params.budgetApprovalToken) {
            const budgetBinding: CartApprovalBinding = {
              purpose: "BUDGET_OVERRIDE",
              userId: user.id,
              cartId: cart.id,
              cartVersion: cart.version,
              operationType: "set",
              dishId: existingItem.dishId,
              oldDishId: null,
              quantity: params.quantity,
              existingBudgetInr: policy.maxBudgetInr ?? 0,
              proposedTotalInr: proposedTotals.totalInr,
              requestedBudgetInr: proposedTotals.totalInr,
              constraints: mergedConstraints as Record<string, unknown>,
            };

            if (needsBudgetOverride && !params.budgetApprovalToken) {
              const exceededBy = proposedTotals.totalInr - policy.maxBudgetInr!;
              return {
                __challengeNeeded: true,
                errorCode: "BUDGET_EXCEEDED",
                httpStatus: 422,
                message: `Proposed cart total (₹${proposedTotals.totalInr}) exceeds your active budget (₹${policy.maxBudgetInr}) by ₹${exceededBy}.`,
                binding: budgetBinding,
                details: {
                  current_budget_inr: policy.maxBudgetInr,
                  budget_inr: policy.maxBudgetInr,
                  proposed_total_inr: proposedTotals.totalInr,
                  exceeded_by_inr: exceededBy,
                  can_request_override: true,
                },
              };
            }

            await consumeCartApprovalChallenge(tx, {
              rawToken: params.budgetApprovalToken!,
              expectedBinding: budgetBinding,
            });

            if (needsBudgetOverride) {
              finalConstraints = {
                ...mergedConstraints,
                budgetOverrideApprovedTotalInr: proposedTotals.totalInr,
                budgetOverrideCartVersion: cart.version + 1,
              };
            }
          }
        }

        await bumpCartVersionOrThrow(tx, cart.id, cart.version, {
          activeConstraints: finalConstraints as Prisma.InputJsonValue,
        });

        await tx.cartItem.update({
          where: { id: existingItem.id },
          data: { quantity: params.quantity },
        });

        await invalidateCartConfirmations(tx, user.id, cart.id);

        return tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          include: CART_INCLUDE,
        });
      }, INTERACTIVE_TX_OPTIONS),
    params.expectedVersion === undefined && !params.budgetApprovalToken,
  );

  if (isTxChallengeRequest(txResult)) {
    return throwWithIssuedChallenge(txResult);
  }

  return { cart: await buildCartDTO(txResult, user) };
}

export async function removeItem(
  user: AuthenticatedUser,
  dishId: string,
  expectedVersion?: number,
): Promise<CartResponse> {
  const db = getDb();

  const updatedCart = await withCartMutationRetry(
    async () =>
      db.$transaction(async (tx) => {
        const cart = await ensureCartRecord(tx, user.id);
        assertExpectedVersion(cart.version, expectedVersion);

        const existingItem = cart.items.find((i) => i.dishId === dishId);
        if (!existingItem) {
          throw new AppError(
            "CART_ITEM_NOT_FOUND",
            `Dish '${dishId}' is not in your cart.`,
            404,
            { dish_id: dishId },
          );
        }

        const removingLastItem = cart.items.length === 1;

        await bumpCartVersionOrThrow(tx, cart.id, cart.version, {
          ...(removingLastItem ? { restaurantId: null } : {}),
        });

        await tx.cartItem.delete({ where: { id: existingItem.id } });
        await invalidateCartConfirmations(tx, user.id, cart.id);

        return tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          include: CART_INCLUDE,
        });
      }, INTERACTIVE_TX_OPTIONS),
    expectedVersion === undefined,
  );

  return { cart: await buildCartDTO(updatedCart, user) };
}

export async function replaceItem(
  user: AuthenticatedUser,
  params: ReplaceCartItemInput,
): Promise<CartResponse> {
  const location = await resolveLocationContext({ user });
  const db = getDb();

  const txResult = await withCartMutationRetry(
    async () =>
      db.$transaction(async (tx): Promise<HydratedCart | TxChallengeRequest> => {
        const cart = await ensureCartRecord(tx, user.id);
        assertExpectedVersion(cart.version, params.expected_version);

        const oldItem = cart.items.find(
          (i) => i.dishId === params.old_dish_id,
        );
        if (!oldItem) {
          throw new AppError(
            "CART_ITEM_NOT_FOUND",
            `Original dish '${params.old_dish_id}' is not in your cart.`,
            404,
            { dish_id: params.old_dish_id },
          );
        }

        const newDish = await tx.dish.findUnique({
          where: { id: params.new_dish_id },
          select: DISH_WITH_RESTAURANT_SELECT,
        });
        if (!newDish) {
          throw new AppError(
            "DISH_NOT_FOUND",
            `Replacement dish '${params.new_dish_id}' not found.`,
            404,
            { dish_id: params.new_dish_id },
          );
        }

        const replacementQty = params.quantity ?? oldItem.quantity;
        assertSafeQuantity(replacementQty, false);

        const existingConstraints = parseStoredCartConstraints(
          cart.activeConstraints,
        );
        const mergedConstraints = mergeCartConstraints({
          existing: existingConstraints,
          incoming: params.constraints,
          currentCartVersion: cart.version,
        });
        const policy = resolveEffectiveCartPolicy(user, mergedConstraints);

        // 1. Validate replacement dish completely before touching original item.
        assertDishAllowedForCart({
          dish: newDish,
          restaurant: newDish.restaurant,
          policy,
          deliveryCity: location.city,
        });

        // 2. Enforce single-restaurant switch approval via server-issued challenge.
        const isSwitchingRestaurant =
          cart.restaurantId !== null &&
          newDish.restaurantId !== cart.restaurantId;

        if (isSwitchingRestaurant) {
          const switchBinding: CartApprovalBinding = {
            purpose: "RESTAURANT_SWITCH",
            userId: user.id,
            cartId: cart.id,
            cartVersion: cart.version,
            operationType: "replace",
            currentRestaurantId: cart.restaurantId!,
            proposedRestaurantId: newDish.restaurantId,
            dishId: newDish.id,
            oldDishId: oldItem.dishId,
            quantity: replacementQty,
          };

          if (!params.switch_approval_token) {
            return {
              __challengeNeeded: true,
              errorCode: "MIXED_RESTAURANT_CART",
              httpStatus: 409,
              message: `Replacement dish belongs to '${newDish.restaurant.name}', not your current cart restaurant '${cart.restaurant?.name ?? cart.restaurantId}'. Explicit approval is required to switch restaurants.`,
              binding: switchBinding,
              details: {
                current_restaurant: cart.restaurant
                  ? { id: cart.restaurant.id, name: cart.restaurant.name }
                  : { id: cart.restaurantId },
                proposed_restaurant: {
                  id: newDish.restaurant.id,
                  name: newDish.restaurant.name,
                },
                cart_version: cart.version,
                requires_switch_approval: true,
              },
            };
          }

          await consumeCartApprovalChallenge(tx, {
            rawToken: params.switch_approval_token,
            expectedBinding: switchBinding,
          });
        }

        // 3. Build proposed lines deterministically.
        const proposedMap = new Map<
          string,
          { unitPriceInr: number; quantity: number; prepMinutes: number }
        >();

        if (isSwitchingRestaurant) {
          proposedMap.set(newDish.id, {
            unitPriceInr: newDish.priceInr,
            quantity: replacementQty,
            prepMinutes: newDish.prepMinutes,
          });
        } else {
          for (const item of cart.items) {
            if (item.dishId === oldItem.dishId) continue;
            proposedMap.set(item.dishId, {
              unitPriceInr: item.dish.priceInr,
              quantity: item.quantity,
              prepMinutes: item.dish.prepMinutes,
            });
          }
          const alreadyInCart = proposedMap.get(newDish.id);
          const finalNewQty = (alreadyInCart?.quantity ?? 0) + replacementQty;
          assertSafeQuantity(finalNewQty, false);
          proposedMap.set(newDish.id, {
            unitPriceInr: newDish.priceInr,
            quantity: finalNewQty,
            prepMinutes: newDish.prepMinutes,
          });
        }

        const proposedLines = [...proposedMap.values()];
        const route = computeRouteMetrics(
          { lat: location.lat, lng: location.lng },
          { lat: newDish.restaurant.lat, lng: newDish.restaurant.lng },
        );
        const proposedTotals = calculateCartTotals(proposedLines);
        const proposedEta = calculateCartEta(proposedLines, route.rawDistanceKm);

        assertProposedCartEtaAndBudget({
          proposedTotalInr: proposedTotals.totalInr,
          proposedEtaMinutes: proposedEta,
          policy: { ...policy, maxBudgetInr: null },
        });

        let finalConstraints = mergedConstraints;
        const needsBudgetOverride =
          policy.maxBudgetInr !== null &&
          proposedTotals.totalInr > policy.maxBudgetInr;

        if (needsBudgetOverride || params.budget_approval_token) {
          const budgetBinding: CartApprovalBinding = {
            purpose: "BUDGET_OVERRIDE",
            userId: user.id,
            cartId: cart.id,
            cartVersion: cart.version,
            operationType: "replace",
            dishId: newDish.id,
            oldDishId: oldItem.dishId,
            quantity: replacementQty,
            existingBudgetInr: policy.maxBudgetInr ?? 0,
            proposedTotalInr: proposedTotals.totalInr,
            requestedBudgetInr: proposedTotals.totalInr,
            constraints: mergedConstraints as Record<string, unknown>,
          };

          if (needsBudgetOverride && !params.budget_approval_token) {
            const exceededBy = proposedTotals.totalInr - policy.maxBudgetInr!;
            return {
              __challengeNeeded: true,
              errorCode: "BUDGET_EXCEEDED",
              httpStatus: 422,
              message: `Proposed cart total (₹${proposedTotals.totalInr}) exceeds your active budget (₹${policy.maxBudgetInr}) by ₹${exceededBy}.`,
              binding: budgetBinding,
              details: {
                current_budget_inr: policy.maxBudgetInr,
                budget_inr: policy.maxBudgetInr,
                proposed_total_inr: proposedTotals.totalInr,
                exceeded_by_inr: exceededBy,
                can_request_override: true,
              },
            };
          }

          await consumeCartApprovalChallenge(tx, {
            rawToken: params.budget_approval_token!,
            expectedBinding: budgetBinding,
          });

          if (needsBudgetOverride) {
            finalConstraints = {
              ...mergedConstraints,
              budgetOverrideApprovedTotalInr: proposedTotals.totalInr,
              budgetOverrideCartVersion: cart.version + 1,
            };
          }
        }

        // 4. Commit atomically only after every validation & approval passes.
        await bumpCartVersionOrThrow(tx, cart.id, cart.version, {
          restaurantId: newDish.restaurantId,
          activeConstraints: finalConstraints as Prisma.InputJsonValue,
        });

        if (isSwitchingRestaurant) {
          await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
          await tx.cartItem.create({
            data: {
              cartId: cart.id,
              dishId: newDish.id,
              quantity: replacementQty,
            },
          });
        } else {
          if (oldItem.dishId !== newDish.id) {
            await tx.cartItem.delete({ where: { id: oldItem.id } });
          }
          const targetLine = proposedMap.get(newDish.id)!;
          await tx.cartItem.upsert({
            where: {
              cartId_dishId: { cartId: cart.id, dishId: newDish.id },
            },
            create: {
              cartId: cart.id,
              dishId: newDish.id,
              quantity: targetLine.quantity,
            },
            update: {
              quantity: targetLine.quantity,
            },
          });
        }

        await invalidateCartConfirmations(tx, user.id, cart.id);

        return tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          include: CART_INCLUDE,
        });
      }, INTERACTIVE_TX_OPTIONS),
    params.expected_version === undefined &&
      !params.budget_approval_token &&
      !params.switch_approval_token,
  );

  if (isTxChallengeRequest(txResult)) {
    return throwWithIssuedChallenge(txResult);
  }

  return { cart: await buildCartDTO(txResult, user) };
}

export async function clearCart(
  user: AuthenticatedUser,
  options?: { resetConstraints?: boolean; expectedVersion?: number },
): Promise<CartResponse> {
  const db = getDb();

  const updatedCart = await withCartMutationRetry(
    async () =>
      db.$transaction(async (tx) => {
        const cart = await ensureCartRecord(tx, user.id);
        assertExpectedVersion(cart.version, options?.expectedVersion);

        await bumpCartVersionOrThrow(tx, cart.id, cart.version, {
          restaurantId: null,
          ...(options?.resetConstraints !== false
            ? { activeConstraints: Prisma.DbNull }
            : {}),
        });

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await invalidateCartConfirmations(tx, user.id, cart.id);

        return tx.cart.findUniqueOrThrow({
          where: { id: cart.id },
          include: CART_INCLUDE,
        });
      }, INTERACTIVE_TX_OPTIONS),
    options?.expectedVersion === undefined,
  );

  return { cart: await buildCartDTO(updatedCart, user) };
}

export async function mutateCart(
  user: AuthenticatedUser,
  input: AddToCartInput,
): Promise<CartResponse> {
  switch (input.mode) {
    case "clear":
      return clearCart(user, {
        resetConstraints: input.reset_constraints ?? true,
        expectedVersion: input.expected_version,
      });
    case "remove":
      return removeItem(user, input.dish_id!, input.expected_version);
    case "set":
      return setQuantity(user, {
        dishId: input.dish_id!,
        quantity: input.quantity!,
        expectedVersion: input.expected_version,
        budgetApprovalToken: input.budget_approval_token,
        constraints: input.constraints,
      });
    case "replace":
      return replaceItem(user, {
        old_dish_id: input.replace_dish_id!,
        new_dish_id: input.dish_id!,
        quantity: input.quantity,
        expected_version: input.expected_version,
        budget_approval_token: input.budget_approval_token,
        switch_approval_token: input.switch_approval_token,
        constraints: input.constraints,
      });
    case "increment":
    default:
      return addItem(user, {
        dishId: input.dish_id!,
        quantity: input.quantity ?? 1,
        expectedVersion: input.expected_version,
        budgetApprovalToken: input.budget_approval_token,
        switchApprovalToken: input.switch_approval_token,
        constraints: input.constraints,
      });
  }
}

export async function validateCart(user: AuthenticatedUser): Promise<{
  checkoutEligible: boolean;
  cart: CartDTO;
}> {
  const { cart } = await getCart(user);
  return { checkoutEligible: cart.checkout_eligible, cart };
}
