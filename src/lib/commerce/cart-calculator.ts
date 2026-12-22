import { AppError } from "@/lib/api/errors";
import { COMMERCE_CONFIG } from "@/lib/config/constants";
import { calculateCartEtaMinutes } from "@/lib/geo/eta";

export const MAX_QUANTITY_PER_DISH = 50;

export interface CalculableCartLine {
  unitPriceInr: number;
  quantity: number;
  prepMinutes: number;
}

export interface CartTotals {
  itemCount: number;
  subtotalInr: number;
  deliveryFeeInr: number;
  taxInr: number;
  totalInr: number;
  requiresHighValueConfirmation: boolean;
}

export function assertSafeQuantity(quantity: number, allowZero: boolean): void {
  if (typeof quantity !== "number" || !Number.isInteger(quantity)) {
    throw new AppError(
      "INVALID_QUANTITY",
      "Quantity must be a whole JSON integer.",
      400,
    );
  }
  const min = allowZero ? 0 : 1;
  if (quantity < min) {
    throw new AppError(
      "INVALID_QUANTITY",
      allowZero
        ? "Quantity cannot be negative."
        : "Quantity must be at least 1.",
      400,
    );
  }
  if (quantity > MAX_QUANTITY_PER_DISH) {
    throw new AppError(
      "CART_LIMIT_EXCEEDED",
      `Maximum allowed quantity per dish is ${MAX_QUANTITY_PER_DISH}.`,
      422,
      { max_quantity_per_dish: MAX_QUANTITY_PER_DISH, requested_quantity: quantity },
    );
  }
}

export function calculateCartTotals(
  items: readonly CalculableCartLine[],
): CartTotals {
  let itemCount = 0;
  let subtotalInr = 0;

  for (const item of items) {
    if (
      !Number.isSafeInteger(item.unitPriceInr) ||
      item.unitPriceInr <= 0 ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new AppError(
        "INVALID_INPUT",
        "Cart item price and quantity must be positive safe integers.",
        400,
      );
    }

    const lineTotal = item.unitPriceInr * item.quantity;
    if (!Number.isSafeInteger(lineTotal)) {
      throw new AppError(
        "CART_LIMIT_EXCEEDED",
        "Cart line total exceeds safe integer limits.",
        422,
      );
    }

    itemCount += item.quantity;
    subtotalInr += lineTotal;
    if (!Number.isSafeInteger(subtotalInr)) {
      throw new AppError(
        "CART_LIMIT_EXCEEDED",
        "Cart subtotal exceeds safe integer limits.",
        422,
      );
    }
  }

  const deliveryFeeInr = COMMERCE_CONFIG.deliveryFeeInr;
  const taxInr = COMMERCE_CONFIG.taxInr;
  const totalInr = subtotalInr + deliveryFeeInr + taxInr;

  return {
    itemCount,
    subtotalInr,
    deliveryFeeInr,
    taxInr,
    totalInr,
    // Strictly greater than INR 2000 (1999 -> false, 2000 -> false, 2001 -> true).
    requiresHighValueConfirmation:
      totalInr > COMMERCE_CONFIG.highValueThresholdInr,
  };
}

/**
 * Parallel-preparation assumption:
 *   cartEta = max(item.prepMinutes) + travelMinutes
 */
export function calculateCartEta(
  items: readonly CalculableCartLine[],
  unroundedHaversineKm: number,
): number | null {
  if (items.length === 0) return null;
  const result = calculateCartEtaMinutes(
    items.map((item) => item.prepMinutes),
    unroundedHaversineKm,
  );
  return result.etaMinutes;
}
