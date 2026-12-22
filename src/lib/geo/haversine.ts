import { DELIVERY_CONFIG } from "@/lib/config/constants";
import { isValidCoordinatePair } from "@/lib/geo/coordinates";

export interface GeoPoint {
  lat: number;
  lng: number;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes great-circle distance in kilometers using the Haversine formula
 * with Earth radius 6371 km. Returns an unrounded floating-point value so
 * downstream travel-time math never loses precision from premature rounding.
 */
export function haversineDistanceKm(from: GeoPoint, to: GeoPoint): number {
  if (!isValidCoordinatePair(from.lat, from.lng)) {
    throw new Error("Invalid origin coordinates.");
  }
  if (!isValidCoordinatePair(to.lat, to.lng)) {
    throw new Error("Invalid destination coordinates.");
  }

  const dLat = (to.lat - from.lat) * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);

  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(lat1) * Math.cos(lat2) * sinHalfLng * sinHalfLng;
  const clamped = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));

  return DELIVERY_CONFIG.earthRadiusKm * c;
}

/**
 * Rounds a distance strictly for display output (never call before travel-time math).
 */
export function roundDistanceKm(distanceKm: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(distanceKm * factor) / factor;
}
