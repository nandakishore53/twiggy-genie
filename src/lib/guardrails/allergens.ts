import type { KnownAllergen } from "@/lib/config/constants";
import { normalizeAllergenAlias } from "@/lib/validation/allergens";

/**
 * Computes the union of profile allergens, session exclusions, and explicit
 * request exclusions. Profile allergens can never be removed by query parameters.
 */
export function mergeExcludedAllergens(
  ...groups: Array<readonly string[] | undefined | null>
): KnownAllergen[] {
  const result = new Set<KnownAllergen>();
  for (const group of groups) {
    if (!group) continue;
    for (const raw of group) {
      const normalized = normalizeAllergenAlias(raw);
      if (normalized) result.add(normalized);
    }
  }
  return [...result];
}

export interface AllergenCheckResult {
  compatible: boolean;
  conflicts: string[];
  malformedMetadata: boolean;
  safetyNote: string;
}

/**
 * Checks dish allergen metadata conservatively against the effective exclusion set.
 * Uses cautious phrasing ("No listed X allergen") rather than medical safety claims.
 */
export function checkDishAllergens(
  dishAllergens: unknown,
  excludedAllergens: readonly KnownAllergen[],
): AllergenCheckResult {
  if (excludedAllergens.length === 0) {
    return {
      compatible: true,
      conflicts: [],
      malformedMetadata: false,
      safetyNote: "No allergen exclusions active.",
    };
  }

  // Treat missing or malformed allergen metadata conservatively when exclusions are active.
  if (!Array.isArray(dishAllergens)) {
    return {
      compatible: false,
      conflicts: ["UNKNOWN_ALLERGEN_METADATA"],
      malformedMetadata: true,
      safetyNote:
        "Allergen metadata is missing or malformed; excluded conservatively.",
    };
  }

  const excludedSet = new Set<KnownAllergen>(excludedAllergens);
  const conflicts = new Set<string>();
  let malformedMetadata = false;

  for (const raw of dishAllergens) {
    if (typeof raw !== "string") {
      malformedMetadata = true;
      continue;
    }
    const normalized = normalizeAllergenAlias(raw);
    if (!normalized) {
      // Unknown raw allergen entry in catalogue: treat conservatively.
      malformedMetadata = true;
      conflicts.add(`unknown:${raw.trim().toLowerCase()}`);
      continue;
    }
    if (excludedSet.has(normalized)) {
      conflicts.add(normalized);
    }
  }

  if (conflicts.size > 0 || malformedMetadata) {
    return {
      compatible: false,
      conflicts: [...conflicts],
      malformedMetadata,
      safetyNote: malformedMetadata
        ? "Contains unrecognized allergen metadata; excluded conservatively."
        : `Contains listed allergen(s): ${[...conflicts].join(", ")}.`,
    };
  }

  return {
    compatible: true,
    conflicts: [],
    malformedMetadata: false,
    safetyNote: `No listed ${excludedAllergens.join(", ")} allergen.`,
  };
}
