import type { DishVegTypeValue, UserDietValue } from "@/lib/config/constants";

const DIET_STRICTNESS: Record<UserDietValue, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

/**
 * Returns the stricter of two diets so additional query/session filters
 * can tighten restrictions but never weaken the user's profile diet.
 */
export function getStricterDiet(
  baseDiet: UserDietValue,
  overrideDiet?: UserDietValue | null,
): UserDietValue {
  if (!overrideDiet) return baseDiet;
  return DIET_STRICTNESS[overrideDiet] > DIET_STRICTNESS[baseDiet]
    ? overrideDiet
    : baseDiet;
}

/**
 * Applies optional `veg_only` / `jain_only` flags strictly on top of base diet.
 * Passing `veg_only: false` never loosens a vegetarian or Jain profile.
 */
export function resolveEffectiveDiet(params: {
  profileDiet: UserDietValue;
  sessionDiet?: UserDietValue | null;
  vegOnly?: boolean;
  jainOnly?: boolean;
}): UserDietValue {
  let effective = getStricterDiet(params.profileDiet, params.sessionDiet);
  if (params.vegOnly === true) {
    effective = getStricterDiet(effective, "veg");
  }
  if (params.jainOnly === true) {
    effective = getStricterDiet(effective, "jain");
  }
  return effective;
}

/**
 * Deterministic dietary compatibility check using structured fields only
 * (never infers veg/nonveg/jain from dish names).
 */
export function isDishDietCompatible(params: {
  vegType: DishVegTypeValue;
  jainFriendly: boolean;
  diet: UserDietValue;
}): boolean {
  switch (params.diet) {
    case "jain":
      return params.vegType === "veg" && params.jainFriendly === true;
    case "veg":
      return params.vegType === "veg";
    case "eggetarian":
      return params.vegType === "veg" || params.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function getAllowedDishVegTypes(
  diet: UserDietValue,
): readonly DishVegTypeValue[] {
  switch (diet) {
    case "jain":
    case "veg":
      return ["veg"];
    case "eggetarian":
      return ["veg", "egg"];
    case "nonveg":
      return ["veg", "egg", "nonveg"];
  }
}
