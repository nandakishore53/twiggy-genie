import { DELIVERY_CONFIG } from "@/lib/config/constants";
import { haversineDistanceKm, roundDistanceKm, type GeoPoint } from "@/lib/geo/haversine";

/**
 * Simulation travel-time formula:
 *   roadDistanceKm = haversineDistanceKm * 1.3
 *   travelMinutes  = max(5, ceil((roadDistanceKm / 20) * 60))
 * Accepts unrounded Haversine distance in km.
 */
export function calculateTravelMinutes(unroundedHaversineKm: number): number {
  if (!Number.isFinite(unroundedHaversineKm) || unroundedHaversineKm < 0) {
    throw new Error("Distance must be a finite non-negative number.");
  }
  const roadDistanceKm =
    unroundedHaversineKm * DELIVERY_CONFIG.roadDistanceFactor;
  const rawMinutes = (roadDistanceKm / DELIVERY_CONFIG.deliverySpeedKmh) * 60;
  return Math.max(DELIVERY_CONFIG.minTravelMinutes, Math.ceil(rawMinutes));
}

export function calculateDishEtaMinutes(
  prepMinutes: number,
  unroundedHaversineKm: number,
): { travelMinutes: number; etaMinutes: number } {
  if (!Number.isFinite(prepMinutes) || prepMinutes <= 0) {
    throw new Error("Preparation time must be positive.");
  }
  const travelMinutes = calculateTravelMinutes(unroundedHaversineKm);
  return {
    travelMinutes,
    etaMinutes: Math.ceil(prepMinutes) + travelMinutes,
  };
}

/**
 * Calculates single-restaurant cart ETA under the parallel-preparation assumption:
 *   cartEtaMinutes = max(item.prepMinutes) + travelMinutes
 */
export function calculateCartEtaMinutes(
  itemPrepMinutes: readonly number[],
  unroundedHaversineKm: number,
): { maxPrepMinutes: number; travelMinutes: number; etaMinutes: number } {
  if (itemPrepMinutes.length === 0) {
    throw new Error("Cart must contain at least one item to compute ETA.");
  }
  for (const prep of itemPrepMinutes) {
    if (!Number.isFinite(prep) || prep <= 0) {
      throw new Error("All item preparation times must be positive.");
    }
  }
  const maxPrepMinutes = Math.max(...itemPrepMinutes);
  const travelMinutes = calculateTravelMinutes(unroundedHaversineKm);
  return {
    maxPrepMinutes,
    travelMinutes,
    etaMinutes: Math.ceil(maxPrepMinutes) + travelMinutes,
  };
}

export function computeRouteMetrics(from: GeoPoint, to: GeoPoint): {
  rawDistanceKm: number;
  displayDistanceKm: number;
  travelMinutes: number;
} {
  const rawDistanceKm = haversineDistanceKm(from, to);
  return {
    rawDistanceKm,
    displayDistanceKm: roundDistanceKm(rawDistanceKm, 2),
    travelMinutes: calculateTravelMinutes(rawDistanceKm),
  };
}
