import type {
  DishVegTypeValue,
  KnownAllergen,
  SupportedCity,
  UserDietValue,
} from "@/lib/config/constants";
import type { EligibilityReasonCode } from "@/lib/guardrails/eligibility";

export interface LocationContext {
  city: SupportedCity;
  lat: number;
  lng: number;
  approximate_location: boolean;
  location_source: "saved_default_address" | "city_centroid_fallback";
}

export interface AppliedFiltersSummary {
  city: SupportedCity;
  effective_diet: UserDietValue;
  excluded_allergens: KnownAllergen[];
  min_price: number | null;
  max_price: number | null;
  min_spice: number | null;
  max_spice: number | null;
  min_rating: number | null;
  max_eta_minutes: number | null;
  include_closed: boolean;
  price_boundary_note: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

/**
 * Agent-safe dish summary. Never includes raw restaurant descriptions.
 */
export interface DishResultDTO {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegTypeValue;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_inr: number;
  prep_minutes: number;
  travel_minutes: number;
  eta_minutes: number;
  rating: number;
  eligible: boolean;
  availability:
    | "AVAILABLE"
    | "UNAVAILABLE_CLOSED_RESTAURANT"
    | "RESTRICTED";
  allergen_note: string;
  eligibility_reasons: EligibilityReasonCode[];
}

export interface MatchingDishSummary {
  id: string;
  name: string;
  veg_type: DishVegTypeValue;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_inr: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  allergen_note: string;
}

/**
 * Agent-safe restaurant result DTO.
 * Intentionally omits raw `description` to defend against prompt injections.
 */
export interface RestaurantResultDTO {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  /** Fastest eligible matching dish ETA (prep + travel). */
  estimated_eta_minutes: number | null;
  matching_dish_count: number;
  minimum_matching_price: number | null;
  matching_dishes: MatchingDishSummary[];
  approximate_location: boolean;
}

export interface CrossRestaurantDishDTO extends DishResultDTO {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    open_hours: string;
    price_band: number;
    distance_km: number;
  };
}
