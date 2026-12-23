export type BudgetOperator = "lt" | "lte";

export interface NormalizedBudgetConstraint {
  /** Original stated INR amount (e.g. 300 for "under ₹300"). */
  amountInr: number;
  /** Semantic comparison operator from user phrasing. */
  operator: BudgetOperator;
  /** Inclusive INR ceiling safe to pass directly to MCP/commerce `max_price`. */
  maxPriceInclusive: number;
  /** Prevents accidental double subtraction across layers. */
  normalized: true;
  /** Raw matched phrase for debugging/tests. */
  rawMatch: string;
}

const STRICT_LT_PREFIX =
  /\b(?:under|below|less\s+than|cheaper\s+than|lower\s+than|strictly\s+under)\s*(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|bucks?|rupees?|inr|rs\.?)?/i;

const STRICT_LT_HINGLISH =
  /(?:₹|rs\.?|inr|रुपये|रुपए)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|bucks?|rupees?|inr|rs\.?|रुपये|रुपए)?\s*(?:ke\s+andar|se\s+kam|se\s+neeche|ke\s+neeche|के\s+अंदर|से\s+कम|के\s+नीचे)/i;

const INCLUSIVE_LTE_PREFIX =
  /\b(?:within|at\s+most|up\s+to|upto|max(?:imum)?|not\s+more\s+than|no\s+more\s+than|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|bucks?|rupees?|inr|rs\.?)?/i;

const INCLUSIVE_LTE_HINGLISH =
  /(?:₹|rs\.?|inr|रुपये|रुपए)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|bucks?|rupees?|inr|rs\.?|रुपये|रुपए)?\s*(?:tak|ke\s+budget\s+me(?:in)?|तक)/i;

function parseNumericAmount(numStr: string, unit?: string): number | null {
  const cleaned = numStr.replace(/,/g, "");
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  const u = unit?.toLowerCase() ?? "";
  const scaled = u === "k" ? parsed * 1000 : parsed;
  const rounded = Math.round(scaled);
  if (!Number.isInteger(rounded) || rounded <= 0 || rounded > 1_000_000) {
    return null;
  }
  return rounded;
}

/**
 * Converts a stated integer INR amount + comparison operator into an inclusive
 * `max_price` integer ceiling. Guards against double-subtraction when already normalized.
 */
export function normalizeBudgetToInclusiveMax(input: {
  amount: number;
  operator: BudgetOperator;
  alreadyNormalized?: boolean;
}): number {
  const rounded = Math.round(input.amount);
  if (!Number.isInteger(rounded) || rounded <= 0) {
    throw new Error("Budget amount must be a positive integer.");
  }
  if (input.alreadyNormalized || input.operator === "lte") {
    return rounded;
  }
  return Math.max(1, rounded - 1);
}

/**
 * Deterministically extracts unambiguous monetary constraints (English & Hinglish)
 * from raw user text so strict phrasing like "under ₹300" ALWAYS yields inclusive
 * `max_price: 299` even if an LLM outputs `max_price: 300`.
 */
export function extractExplicitBudgetFromText(
  text: string,
): NormalizedBudgetConstraint | null {
  const input = text.trim();
  if (!input) return null;

  // Check strict (<) patterns FIRST so "under ₹300" never falls into inclusive matching.
  for (const regex of [STRICT_LT_PREFIX, STRICT_LT_HINGLISH]) {
    const match = regex.exec(input);
    if (match && match[1]) {
      const amount = parseNumericAmount(match[1], match[2]);
      if (amount !== null) {
        return {
          amountInr: amount,
          operator: "lt",
          maxPriceInclusive: normalizeBudgetToInclusiveMax({
            amount,
            operator: "lt",
          }),
          normalized: true,
          rawMatch: match[0].trim(),
        };
      }
    }
  }

  for (const regex of [INCLUSIVE_LTE_PREFIX, INCLUSIVE_LTE_HINGLISH]) {
    const match = regex.exec(input);
    if (match && match[1]) {
      const amount = parseNumericAmount(match[1], match[2]);
      if (amount !== null) {
        return {
          amountInr: amount,
          operator: "lte",
          maxPriceInclusive: normalizeBudgetToInclusiveMax({
            amount,
            operator: "lte",
          }),
          normalized: true,
          rawMatch: match[0].trim(),
        };
      }
    }
  }

  return null;
}

/**
 * Reconciles an LLM-proposed max_price against any unambiguous monetary expression
 * in the original user message. Always prefers the stricter valid constraint and
 * prevents double subtraction.
 */
export function reconcileMaxPriceWithUserText(params: {
  userMessage: string;
  llmBudget?: { amount: number; operator: BudgetOperator } | null;
  llmMaxPrice?: number | null;
}): NormalizedBudgetConstraint | null {
  const fromText = extractExplicitBudgetFromText(params.userMessage);

  let fromLlm: NormalizedBudgetConstraint | null = null;
  if (params.llmBudget && params.llmBudget.amount > 0) {
    fromLlm = {
      amountInr: Math.round(params.llmBudget.amount),
      operator: params.llmBudget.operator,
      maxPriceInclusive: normalizeBudgetToInclusiveMax({
        amount: params.llmBudget.amount,
        operator: params.llmBudget.operator,
      }),
      normalized: true,
      rawMatch: `llm:${params.llmBudget.operator}:${params.llmBudget.amount}`,
    };
  } else if (
    params.llmMaxPrice !== undefined &&
    params.llmMaxPrice !== null &&
    params.llmMaxPrice > 0
  ) {
    fromLlm = {
      amountInr: Math.round(params.llmMaxPrice),
      operator: "lte",
      maxPriceInclusive: Math.round(params.llmMaxPrice),
      normalized: true,
      rawMatch: `llm:max_price:${params.llmMaxPrice}`,
    };
  }

  if (fromText && fromLlm) {
    // If LLM contradicted explicit strict text (e.g. text "under 300" -> 299 vs LLM 300),
    // the stricter explicit user constraint MUST win.
    return fromText.maxPriceInclusive <= fromLlm.maxPriceInclusive
      ? fromText
      : fromLlm;
  }

  return fromText ?? fromLlm;
}

const NON_LITERAL_SEARCH_STOPWORDS = new Set([
  "spicy",
  "mild",
  "hot",
  "teekha",
  "veg",
  "vegetarian",
  "nonveg",
  "non-veg",
  "jain",
  "eggetarian",
  "cheap",
  "cheaper",
  "sasta",
  "fast",
  "quick",
  "healthy",
  "tasty",
  "nice",
  "good",
  "best",
  "light",
  "heavy",
  "filling",
  "fresh",
  "warm",
  "delicious",
  "yummy",
  "simple",
  "comfort",
  "authentic",
  "traditional",
  "budget",
  "affordable",
  "inexpensive",
  "food",
  "dish",
  "dishes",
  "meal",
  "meals",
  "dinner",
  "lunch",
  "breakfast",
  "brunch",
  "supper",
  "something",
  "anything",
  "kuch",
  "khana",
  "option",
  "options",
  "item",
  "items",
  "please",
  "dikhao",
  "batao",
  "chahiye",
  "order",
  "find",
  "show",
  "under",
  "below",
  "within",
  "without",
  "no",
  "a",
  "an",
  "the",
  "for",
  "me",
  "some",
]);

/**
 * Strips non-literal filter adjectives/stop-words that LLMs sometimes leak into
 * `query` or `dish_name` (e.g., "spicy", "vegetarian", "food", "kuch spicy"),
 * which would otherwise break substring matching against dish/restaurant names.
 * Preserves literal dish, ingredient, cuisine, and restaurant names (e.g.,
 * "Spice House 7", "chicken biryani", "paneer tikka").
 */
export function sanitizeFreeTextSearchQuery(
  rawQuery?: string | null,
): string | undefined {
  if (!rawQuery) return undefined;
  const cleaned = rawQuery
    .trim()
    .split(/\s+/)
    .filter((token) => {
      const bare = token.toLowerCase().replace(/^[^a-z0-9-]+|[^a-z0-9-]+$/g, "");
      return bare.length > 0 && !NON_LITERAL_SEARCH_STOPWORDS.has(bare);
    })
    .join(" ")
    .trim();

  return cleaned.length > 0 ? cleaned : undefined;
}

export type BudgetScope = "total" | "per_item" | "per_person" | "ambiguous";

/**
 * Distinguishes whether a monetary limit applies to the entire cart total,
 * each individual item, or per person. Defaults to `"total"` so singular
 * requests like "under ₹300" ALWAYS protect the complete cart total.
 */
export function detectBudgetScope(text: string): BudgetScope {
  const lower = text.toLowerCase();
  if (/\b(per\s+person|per\s+head|a\s+head|each\s+person|for\s+each\s+person)\b/.test(lower)) {
    return "per_person";
  }
  if (/\b(each|per\s+item|per\s+dish|per\s+plate|per\s+meal|apiece|har\s+ek)\b/.test(lower)) {
    return "per_item";
  }
  if (/\b(total|altogether|in\s+total|overall|combined|kul\s+milake)\b/.test(lower)) {
    return "total";
  }
  return "total";
}

const ALLERGEN_EXTRACTION_PATTERNS: Array<{
  allergen: import("@/lib/config/constants").KnownAllergen;
  regex: RegExp;
}> = [
  {
    allergen: "peanut",
    regex: /\b(?:peanuts?|groundnuts?|moongfali)\b/i,
  },
  {
    allergen: "tree_nut",
    regex: /\b(?:tree\s+nuts?|almonds?|cashews?|walnuts?|pistachios?|badam|kaju|nuts?)\b|काजू|बादाम|अखरोट|पिस्ता/i,
  },
  {
    allergen: "dairy",
    regex: /\b(?:dairy|milk|lactose|butter|ghee|cheese|curd|yogurt)\b|डेयरी|दूध|घी|मक्खन|दही/i,
  },
  {
    allergen: "soy",
    regex: /\b(?:soy|soya|soybean|tofu)\b|सोया|सोयाबीन|टोफू/i,
  },
  {
    allergen: "egg",
    regex: /\b(?:eggs?|anda|ande)\b|अंडा|अंडे/i,
  },
  {
    allergen: "gluten",
    regex: /\b(?:gluten|wheat|maida)\b|ग्लूटेन|गेहूं|मैदा/i,
  },
  {
    allergen: "shellfish",
    regex: /\b(?:shellfish|prawns?|shrimps?|crabs?|lobsters?)\b|झींगा|शेलफिश/i,
  },
  {
    allergen: "peanut",
    regex: /मूंगफली|पीनट्स?|पीनट/i,
  },
];

const SAFETY_EXCLUSION_CONTEXT =
  /\b(?:no|without|avoid|exclude|skip|free|allergic|allergy|allergies|intolerant|cannot\s+eat|can't\s+eat|don't\s+eat|dont\s+eat|nahi|nahin|bilkul\s+nahi|mat)\b|नहीं|बिल्कुल\s+नहीं|एलर्जी|बिना|मत/i;

/**
 * Deterministically extracts explicitly stated allergen exclusions from user text
 * (English & Hinglish), even when the allergen is NOT in the permanent profile
 * and even if the LLM omits it on a turn.
 */
export function extractExplicitAllergensFromText(
  text: string,
): import("@/lib/config/constants").KnownAllergen[] {
  const input = text.trim();
  if (!input || !SAFETY_EXCLUSION_CONTEXT.test(input)) return [];

  const found = new Set<import("@/lib/config/constants").KnownAllergen>();
  // Split into clauses so "chicken curry, no peanuts" captures peanut without false positives.
  const clauses = input.split(/[,;.!?]|\bbut\b|\band\b/i);
  for (const clause of clauses) {
    const c = clause.trim();
    if (!c) continue;
    // Also handle "peanut-free", "dairy free", "gluten-free" directly inside clause.
    const isNegativeClause =
      SAFETY_EXCLUSION_CONTEXT.test(c) || /-free\b|\bfree\b/i.test(c);
    if (!isNegativeClause) continue;
    for (const entry of ALLERGEN_EXTRACTION_PATTERNS) {
      if (entry.regex.test(c)) {
        found.add(entry.allergen);
      }
    }
  }

  // Fallback for multi-allergen lists after a single negation: "no peanuts, dairy or soy"
  const listMatch =
    /\b(?:no|without|avoid|exclude|allergic\s+to|allergy\s+to)\s+(.+)$/i.exec(input);
  if (listMatch && listMatch[1]) {
    const tail = listMatch[1];
    for (const entry of ALLERGEN_EXTRACTION_PATTERNS) {
      if (entry.regex.test(tail)) {
        found.add(entry.allergen);
      }
    }
  }

  return [...found];
}

/**
 * Extracts explicit dietary self-identification from user text (tightening only).
 */
export function extractExplicitDietFromText(
  text: string,
): import("@/lib/config/constants").UserDietValue | null {
  const lower = text.toLowerCase();
  if (/\b(?:i\s+am|i'm|im|actually|strictly|make\s+it|only)\s+(?:a\s+)?jain\b/.test(lower)) {
    return "jain";
  }
  if (/\b(?:i\s+am|i'm|im|actually|strictly|only)\s+(?:a\s+)?(?:vegetarian|veg)\b/.test(lower)) {
    return "veg";
  }
  if (/\b(?:i\s+am|i'm|im|actually|strictly)\s+(?:an\s+)?eggetarian\b/.test(lower)) {
    return "eggetarian";
  }
  if (/\b(?:pure\s+veg|veg\s+only|strictly\s+veg)\b/.test(lower) || /शाकाहारी|वेज\s*खाना|सिर्फ\s*वेज/.test(text)) {
    return "veg";
  }
  if (/जैन\s*खाना|मैं\s*जैन/.test(text)) {
    return "jain";
  }
  return null;
}

/**
 * True when a user message states a new dietary or allergen safety restriction.
 */
export function hasNewSafetyRestriction(text: string): boolean {
  return (
    extractExplicitAllergensFromText(text).length > 0 ||
    extractExplicitDietFromText(text) !== null
  );
}

/**
 * Deterministic check for explicit spice intent when Gemini omits `min_spice`.
 */
export function extractExplicitSpiceFromText(
  text: string,
): { minSpice?: number; maxSpice?: number } {
  const lower = text.toLowerCase();
  if (/\b(?:very\s+spicy|extra\s+spicy|super\s+spicy|bahut\s+teekha)\b/.test(lower)) {
    return { minSpice: 4 };
  }
  if (/\b(?:not\s+spicy|less\s+spicy|mild|non-spicy|no\s+spice|kam\s+teekha|fika)\b/.test(lower) || /कम\s+तीखा|फीका|हल्का/.test(text)) {
    return { maxSpice: 2 };
  }
  if (/\b(?:spicy|teekha|tikha|hot\s+and\s+spicy|mirchi)\b/.test(lower) || /तीखा|मिर्ची/.test(text)) {
    return { minSpice: 3 };
  }
  return {};
}

/**
 * Deterministic check for explicit delivery ETA ceiling (e.g. "within 30 minutes").
 */
export function extractExplicitEtaFromText(text: string): number | null {
  const match =
    /\b(?:within|under|in|less\s+than|max(?:imum)?)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i.exec(
      text,
    );
  if (!match || !match[1]) return null;
  const mins = Number(match[1]);
  return Number.isInteger(mins) && mins > 0 && mins <= 300 ? mins : null;
}
