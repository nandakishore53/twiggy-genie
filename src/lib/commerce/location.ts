import { SUPPORTED_CITIES, type SupportedCity } from "@/lib/config/constants";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import type { LocationContext } from "@/lib/commerce/types";

function isSupportedCity(value: string | null | undefined): value is SupportedCity {
  return (
    typeof value === "string" &&
    (SUPPORTED_CITIES as readonly string[]).includes(value)
  );
}

/**
 * Resolves browse/ETA coordinates for the target city without ever reusing
 * coordinates from a different city or silently altering the user's saved address.
 */
export async function resolveLocationContext(params: {
  user: AuthenticatedUser;
  requestedCity?: SupportedCity;
  overrideCoords?: { lat: number; lng: number };
}): Promise<LocationContext> {
  if (params.overrideCoords) {
    const city: SupportedCity =
      params.requestedCity ??
      (isSupportedCity(params.user.city) ? params.user.city : undefined) ??
      "Bengaluru";
    return {
      city,
      lat: params.overrideCoords.lat,
      lng: params.overrideCoords.lng,
      approximate_location: false,
      location_source: "saved_default_address",
    };
  }

  // Reuse preloaded defaultAddress from requireAuth() to avoid an extra DB round trip.
  const defaultAddress =
    params.user.defaultAddress !== undefined
      ? params.user.defaultAddress
      : await getDb().address.findFirst({
          where: { userId: params.user.id, isDefault: true },
          select: { city: true, lat: true, lng: true },
        });

  const targetCity: SupportedCity =
    params.requestedCity ??
    (isSupportedCity(defaultAddress?.city) ? defaultAddress.city : undefined) ??
    (isSupportedCity(params.user.city) ? params.user.city : undefined) ??
    "Bengaluru";

  // Only reuse saved address coordinates when the address belongs to the target city.
  if (defaultAddress && defaultAddress.city === targetCity) {
    const isApproxEvalLabel =
      params.user.isEvalUser &&
      Math.abs(defaultAddress.lat - getCityCentroid(targetCity).lat) < 0.0001 &&
      Math.abs(defaultAddress.lng - getCityCentroid(targetCity).lng) < 0.0001;

    return {
      city: targetCity,
      lat: defaultAddress.lat,
      lng: defaultAddress.lng,
      approximate_location: isApproxEvalLabel,
      location_source: isApproxEvalLabel
        ? "city_centroid_fallback"
        : "saved_default_address",
    };
  }

  const centroid = getCityCentroid(targetCity);
  return {
    city: targetCity,
    lat: centroid.lat,
    lng: centroid.lng,
    approximate_location: true,
    location_source: "city_centroid_fallback",
  };
}
