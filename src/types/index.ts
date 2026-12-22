import type {
  DishVegTypeValue,
  KnownAllergen,
  SupportedCity,
  UserDietValue,
} from "@/lib/config/constants";

/**
 * Persistent conversational constraints stored on Cart and Conversation.
 * Profile restrictions are enforced separately and can never be weakened by tool args.
 */
export interface ActiveConstraints {
  maxTotalInr?: number;
  excludedAllergens?: KnownAllergen[];
  diet?: UserDietValue;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  cuisinePreference?: string;
  lastRestaurantId?: string;
  lastDishId?: string;
}

export interface CityCentroid {
  city: SupportedCity;
  lat: number;
  lng: number;
}

export interface DishSummary {
  id: string;
  restaurantId: string;
  name: string;
  vegType: DishVegTypeValue;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: KnownAllergen[];
  priceInr: number;
  prepMinutes: number;
  rating: number;
}
