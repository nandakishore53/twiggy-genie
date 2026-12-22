import type {
  DishVegTypeValue,
  KnownAllergen,
  UserDietValue,
} from "@/lib/config/constants";
import type { EligibilityReasonCode } from "@/lib/guardrails/eligibility";

export interface CanonicalCartConstraints {
  maxTotalInr?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  diet?: UserDietValue;
  excludedAllergens?: KnownAllergen[];
  /** Explicit one-order approved budget increase bound to a cart state. */
  budgetOverrideApprovedTotalInr?: number;
  budgetOverrideCartVersion?: number;
}

export interface CartViolation {
  code: string;
  message: string;
  dish_id?: string;
  details?: Record<string, unknown>;
}

export interface CartWarning {
  code: string;
  message: string;
}

export interface CartRestaurantDTO {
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
  approximate_location: boolean;
}

export interface CartItemDTO {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  quantity: number;
  unit_price_inr: number;
  line_total_inr: number;
  veg_type: DishVegTypeValue;
  jain_friendly: boolean;
  allergens: string[];
  spice_level: number;
  prep_minutes: number;
  rating: number;
  eligible: boolean;
  allergen_note: string;
  eligibility_reasons: EligibilityReasonCode[];
}

export interface CartDTO {
  id: string;
  version: number;
  restaurant: CartRestaurantDTO | null;
  items: CartItemDTO[];
  item_count: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  estimated_eta_minutes: number | null;
  budget_inr: number | null;
  remaining_budget_inr: number | null;
  requires_high_value_confirmation: boolean;
  checkout_eligible: boolean;
  active_constraints: CanonicalCartConstraints;
  violations: CartViolation[];
  warnings: CartWarning[];
}

export interface CartResponse {
  cart: CartDTO;
}

export type CartMutationMode =
  | "increment"
  | "set"
  | "remove"
  | "replace"
  | "clear";
