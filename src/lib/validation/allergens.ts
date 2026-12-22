import { z } from "zod";
import { KNOWN_ALLERGENS, type KnownAllergen } from "@/lib/config/constants";

const ALLERGEN_ALIASES: Record<string, KnownAllergen> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",

  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  "tree-nut": "tree_nut",
  "tree-nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",

  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  ghee: "dairy",
  butter: "dairy",
  cream: "dairy",

  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  barley: "gluten",
  rye: "gluten",

  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  "soy sauce": "soy",
  tofu: "soy",

  egg: "egg",
  eggs: "egg",

  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
};

export function normalizeAllergenAlias(raw: string): KnownAllergen | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[key] ?? null;
}

/**
 * Validates, normalizes aliases/casing, and deduplicates allergen lists.
 * Never silently discards unknown allergen restrictions.
 */
export const allergensListSchema = z
  .array(z.string().trim().min(1, "Allergen entries cannot be empty."))
  .max(20, "Too many allergens supplied.")
  .transform((items, ctx): KnownAllergen[] => {
    const normalized = new Set<KnownAllergen>();
    const unsupported: string[] = [];

    for (const item of items) {
      const mapped = normalizeAllergenAlias(item);
      if (!mapped) {
        unsupported.push(item);
      } else {
        normalized.add(mapped);
      }
    }

    if (unsupported.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `Unsupported allergen(s): ${unsupported.join(", ")}. Supported values: ${KNOWN_ALLERGENS.join(", ")}.`,
      });
      return z.NEVER;
    }

    return [...normalized];
  });
