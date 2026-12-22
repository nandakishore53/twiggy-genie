import crypto from "node:crypto";
import { COMMERCE_CONFIG } from "@/lib/config/constants";
import type { OrderAddressSnapshotDTO, OrderItemDTO } from "@/lib/commerce/order-types";

export const ORDER_CONFIRMATION_TTL_SECONDS =
  COMMERCE_CONFIG.confirmationTtlSeconds; // 300s (5 minutes)

export const HIGH_VALUE_CHALLENGE_TTL_SECONDS = 180; // 3 minutes, capped at preview expiry

export const HIGH_VALUE_THRESHOLD_INR = COMMERCE_CONFIG.highValueThresholdInr; // 2000

export function requiresHighValueConfirmation(totalInr: number): boolean {
  return totalInr > HIGH_VALUE_THRESHOLD_INR;
}

export function generateOrderNumber(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `TWG-${y}${m}${d}-${suffix}`;
}

export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableSerialize(v)}`).join(",")}}`;
}

export interface CanonicalOrderSnapshot {
  userId: string;
  cartId: string;
  cartVersion: number;
  restaurantId: string;
  restaurantName: string;
  items: Array<{
    dishId: string;
    quantity: number;
    unitPriceInr: number;
    lineTotalInr: number;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    spiceLevel: number;
  }>;
  subtotalInr: number;
  deliveryFeeInr: number;
  taxInr: number;
  totalInr: number;
  address: OrderAddressSnapshotDTO;
  effectiveDiet: string;
  excludedAllergens: string[];
  effectiveBudgetInr: number | null;
  constraints: Record<string, unknown>;
  requiresHighValueConfirm: boolean;
}

export function buildCanonicalOrderSnapshot(params: {
  userId: string;
  cartId: string;
  cartVersion: number;
  restaurantId: string;
  restaurantName: string;
  items: readonly OrderItemDTO[];
  subtotalInr: number;
  deliveryFeeInr: number;
  taxInr: number;
  totalInr: number;
  address: OrderAddressSnapshotDTO;
  effectiveDiet: string;
  excludedAllergens: readonly string[];
  effectiveBudgetInr: number | null;
  constraints: Record<string, unknown>;
}): { snapshot: CanonicalOrderSnapshot; hash: string } {
  const sortedItems = [...params.items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((item) => ({
      dishId: item.dish_id,
      quantity: item.quantity,
      unitPriceInr: item.unit_price_inr,
      lineTotalInr: item.line_total_inr,
      vegType: item.veg_type,
      jainFriendly: item.jain_friendly,
      allergens: [...item.allergens].sort(),
      spiceLevel: item.spice_level,
    }));

  const snapshot: CanonicalOrderSnapshot = {
    userId: params.userId,
    cartId: params.cartId,
    cartVersion: params.cartVersion,
    restaurantId: params.restaurantId,
    restaurantName: params.restaurantName,
    items: sortedItems,
    subtotalInr: params.subtotalInr,
    deliveryFeeInr: params.deliveryFeeInr,
    taxInr: params.taxInr,
    totalInr: params.totalInr,
    address: {
      id: params.address.id,
      label: params.address.label,
      street: params.address.street,
      city: params.address.city,
      lat: params.address.lat,
      lng: params.address.lng,
      version: params.address.version,
      approximate_location: params.address.approximate_location,
    },
    effectiveDiet: params.effectiveDiet,
    excludedAllergens: [...params.excludedAllergens].sort(),
    effectiveBudgetInr: params.effectiveBudgetInr,
    constraints: params.constraints,
    requiresHighValueConfirm: requiresHighValueConfirmation(params.totalInr),
  };

  const hash = crypto
    .createHash("sha256")
    .update(stableSerialize(snapshot), "utf8")
    .digest("hex");

  return { snapshot, hash };
}
