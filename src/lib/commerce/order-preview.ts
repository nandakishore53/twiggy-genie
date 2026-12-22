import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { SAFE_ADDRESS_SELECT, SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT } from "@/lib/auth/types";
import type { SupportedCity } from "@/lib/config/constants";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS, lockUserCart } from "@/lib/db/tx";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import { computeRouteMetrics } from "@/lib/geo/eta";
import {
  calculateCartEta,
  calculateCartTotals,
} from "@/lib/commerce/cart-calculator";
import { parseStoredCartConstraints } from "@/lib/commerce/cart-constraints";
import {
  ORDER_CONFIRMATION_TTL_SECONDS,
  HIGH_VALUE_THRESHOLD_INR,
  buildCanonicalOrderSnapshot,
} from "@/lib/commerce/order-calculator";
import {
  generateOpaqueConfirmationToken,
  invalidatePreviousOrderPreviews,
} from "@/lib/commerce/order-confirmation";
import type {
  OrderAddressSnapshotDTO,
  OrderItemDTO,
  OrderPreviewDTO,
} from "@/lib/commerce/order-types";
import {
  assertDishAllowedForCart,
  assertProposedCartEtaAndBudget,
  resolveEffectiveCartPolicy,
} from "@/lib/guardrails/cart-guardrails";

export const ORDER_CART_INCLUDE = {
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
    orderBy: [{ dishId: "asc" }],
  },
} satisfies Prisma.CartInclude;

/**
 * Resolves authoritative delivery address snapshot for preview and checkout.
 * Standard users require a saved default address. Evaluation users may fall back
 * to their documented approximate city centroid.
 */
export async function resolveCheckoutAddress(
  tx: Prisma.TransactionClient,
  user: Pick<AuthenticatedUser, "id" | "isEvalUser" | "city">,
  preloadedDefaultAddress?: {
    id: string;
    label: string;
    street: string;
    city: string;
    lat: number;
    lng: number;
    version: number;
  } | null,
): Promise<OrderAddressSnapshotDTO> {
  const defaultAddress =
    preloadedDefaultAddress !== undefined
      ? preloadedDefaultAddress
      : await tx.address.findFirst({
          where: { userId: user.id, isDefault: true },
          select: SAFE_ADDRESS_SELECT,
        });

  if (defaultAddress) {
    const centroid = getCityCentroid(defaultAddress.city as SupportedCity);
    const isApproxEval =
      user.isEvalUser &&
      centroid !== undefined &&
      Math.abs(defaultAddress.lat - centroid.lat) < 0.0001 &&
      Math.abs(defaultAddress.lng - centroid.lng) < 0.0001;

    return {
      id: defaultAddress.id,
      label: defaultAddress.label,
      street: defaultAddress.street,
      city: defaultAddress.city,
      lat: defaultAddress.lat,
      lng: defaultAddress.lng,
      version: defaultAddress.version,
      approximate_location: isApproxEval,
    };
  }

  if (user.isEvalUser && user.city) {
    const centroid = getCityCentroid(user.city as SupportedCity);
    if (centroid) {
      return {
        id: null,
        label: "Approximate City Centroid",
        street: `Approximate city center (${user.city}, eval fallback)`,
        city: user.city,
        lat: centroid.lat,
        lng: centroid.lng,
        version: null,
        approximate_location: true,
      };
    }
  }

  throw new AppError(
    "DELIVERY_ADDRESS_REQUIRED",
    "Please add a default delivery address before previewing or placing an order.",
    422,
  );
}

/**
 * Shared validation helper used by BOTH previewOrder and placeOrder so all
 * cart, restaurant, address, diet, allergen, spice, ETA, budget, and snapshot
 * rules stay strictly identical.
 */
export async function validateOrderSnapshot(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const userRow = await tx.user.findUnique({
    where: { id: userId },
    select: SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
  });
  if (!userRow) {
    throw new AppError("UNAUTHORIZED", "Authenticated user not found.", 401);
  }
  const { addresses, ...liveUser } = userRow;

  const cart = await tx.cart.findUnique({
    where: { userId: liveUser.id },
    include: ORDER_CART_INCLUDE,
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    throw new AppError(
      "EMPTY_CART",
      "Your cart is empty. Add eligible dishes before previewing or placing an order.",
      422,
    );
  }

  const address = await resolveCheckoutAddress(tx, liveUser, addresses[0] ?? null);
  const constraints = parseStoredCartConstraints(cart.activeConstraints);
  const policy = resolveEffectiveCartPolicy(liveUser, constraints);

  // Every item must still belong to the active cart restaurant and pass all guardrails.
  for (const item of cart.items) {
    if (item.quantity <= 0) {
      throw new AppError(
        "INVALID_QUANTITY",
        `Invalid quantity for dish '${item.dish.id}'.`,
        422,
      );
    }
    if (item.dish.restaurantId !== cart.restaurant.id) {
      throw new AppError(
        "CART_CHANGED",
        "Cart contains items from multiple restaurants.",
        409,
      );
    }
    assertDishAllowedForCart({
      dish: item.dish,
      restaurant: cart.restaurant,
      policy,
      deliveryCity: address.city,
    });
  }

  const calculableLines = cart.items.map((item) => ({
    unitPriceInr: item.dish.priceInr,
    quantity: item.quantity,
    prepMinutes: item.dish.prepMinutes,
  }));

  const totals = calculateCartTotals(calculableLines);
  const route = computeRouteMetrics(
    { lat: address.lat, lng: address.lng },
    { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
  );
  const etaMinutes = calculateCartEta(calculableLines, route.rawDistanceKm);
  if (etaMinutes === null) {
    throw new AppError("EMPTY_CART", "Unable to calculate ETA for empty cart.", 422);
  }

  assertProposedCartEtaAndBudget({
    proposedTotalInr: totals.totalInr,
    proposedEtaMinutes: etaMinutes,
    policy,
  });

  const itemDtos: OrderItemDTO[] = cart.items.map((item) => ({
    dish_id: item.dish.id,
    dish_name: item.dish.name,
    unit_price_inr: item.dish.priceInr,
    quantity: item.quantity,
    line_total_inr: item.dish.priceInr * item.quantity,
    veg_type: item.dish.vegType,
    jain_friendly: item.dish.jainFriendly,
    allergens: item.dish.allergens,
    spice_level: item.dish.spiceLevel,
  }));

  const { snapshot, hash } = buildCanonicalOrderSnapshot({
    userId: liveUser.id,
    cartId: cart.id,
    cartVersion: cart.version,
    restaurantId: cart.restaurant.id,
    restaurantName: cart.restaurant.name,
    items: itemDtos,
    subtotalInr: totals.subtotalInr,
    deliveryFeeInr: totals.deliveryFeeInr,
    taxInr: totals.taxInr,
    totalInr: totals.totalInr,
    address,
    effectiveDiet: policy.effectiveDiet,
    excludedAllergens: policy.excludedAllergens,
    effectiveBudgetInr: policy.maxBudgetInr,
    constraints: constraints as Record<string, unknown>,
  });

  return {
    liveUser,
    cart,
    restaurant: cart.restaurant,
    address,
    constraints,
    policy,
    totals,
    route,
    etaMinutes,
    itemDtos,
    snapshot,
    snapshotHash: hash,
  };
}

/**
 * Validates the authenticated user's cart, invalidates previous unused previews,
 * and issues a fresh single-use opaque confirmation ID (5-minute TTL).
 * Never places an order or clears the cart.
 */
export async function previewOrder(
  user: AuthenticatedUser,
  options?: { now?: Date },
): Promise<OrderPreviewDTO> {
  const now = options?.now ?? new Date();
  const expiresAt = new Date(
    now.getTime() + ORDER_CONFIRMATION_TTL_SECONDS * 1000,
  );
  const { rawToken, tokenHash } = generateOpaqueConfirmationToken();

  const db = getDb();

  // Lock the user's cart row FIRST to match placeOrder/profile/address canonical
  // lock ordering and avoid a redundant post-lock cart version re-read.
  return db.$transaction(async (tx) => {
    await lockUserCart(tx, user.id);
    const validated = await validateOrderSnapshot(tx, user.id);

    await invalidatePreviousOrderPreviews(tx, user.id, validated.cart.id, now);

    await tx.orderConfirmation.create({
      data: {
        userId: user.id,
        cartId: validated.cart.id,
        cartVersion: validated.cart.version,
        restaurantId: validated.restaurant.id,
        tokenHash,
        cartSnapshotHash: validated.snapshotHash,
        cartSnapshot: validated.snapshot as unknown as Prisma.InputJsonValue,
        subtotalInr: validated.totals.subtotalInr,
        deliveryFeeInr: validated.totals.deliveryFeeInr,
        taxInr: validated.totals.taxInr,
        totalInr: validated.totals.totalInr,
        addressId: validated.address.id,
        addressVersion: validated.address.version,
        addressSnapshot: validated.address as unknown as Prisma.InputJsonValue,
        constraintsSnapshot: validated.constraints as Prisma.InputJsonValue,
        stage: "PREVIEWED",
        requiresHighValueConfirm: validated.totals.requiresHighValueConfirmation,
        expiresAt,
      },
    });

    return {
      confirmation_id: rawToken,
      expires_at: expiresAt.toISOString(),
      restaurant: {
        id: validated.restaurant.id,
        name: validated.restaurant.name,
        city: validated.restaurant.city,
        cuisine: validated.restaurant.cuisine,
        distance_km: validated.route.displayDistanceKm,
        travel_minutes: validated.route.travelMinutes,
        approximate_location: validated.address.approximate_location,
      },
      items: validated.itemDtos,
      item_count: validated.totals.itemCount,
      subtotal_inr: validated.totals.subtotalInr,
      delivery_fee_inr: validated.totals.deliveryFeeInr,
      tax_inr: validated.totals.taxInr,
      total_inr: validated.totals.totalInr,
      estimated_eta_minutes: validated.etaMinutes,
      delivery_address: validated.address,
      requires_high_value_confirmation:
        validated.totals.requiresHighValueConfirmation,
      requires_user_confirmation: true,
      high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
      cart_version: validated.cart.version,
    };
  }, INTERACTIVE_TX_OPTIONS);
}
