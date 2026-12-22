import type { SupportedCity } from "@/lib/config/constants";

export interface CityCentroidInfo {
  city: SupportedCity;
  lat: number;
  lng: number;
  /** Approximate mean computed from all 20 official dataset restaurants in the city. */
  isApproximate: true;
  sampleCount: number;
  source: "official-dataset-mean";
}

/**
 * Verified approximate city centroids derived from `dataset/restaurants.json`
 * (20 restaurants per city). Used exclusively as a fallback for evaluation users
 * who supply only a city name. Never presented as an exact user street address.
 */
export const CITY_CENTROIDS: Record<SupportedCity, CityCentroidInfo> = {
  Bengaluru: {
    city: "Bengaluru",
    lat: 12.96801,
    lng: 77.5871,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
  Mumbai: {
    city: "Mumbai",
    lat: 19.05897,
    lng: 72.87822,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
  Delhi: {
    city: "Delhi",
    lat: 28.62248,
    lng: 77.21457,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
  Hyderabad: {
    city: "Hyderabad",
    lat: 17.38923,
    lng: 78.48036,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
  Pune: {
    city: "Pune",
    lat: 18.51159,
    lng: 73.87447,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
  Chennai: {
    city: "Chennai",
    lat: 13.06893,
    lng: 80.27467,
    isApproximate: true,
    sampleCount: 20,
    source: "official-dataset-mean",
  },
};

export function getCityCentroid(city: SupportedCity): CityCentroidInfo {
  return CITY_CENTROIDS[city];
}
