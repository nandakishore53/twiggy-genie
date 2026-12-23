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
  /\b(?:under|below|less\s+than|cheaper\s+than|lower\s+than|strictly\s+under)\s*(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|bucks?\b|rupees?\b|inr\b|rs\.?)?/gi;

const STRICT_LT_HINGLISH =
  /(?:₹|rs\.?|inr|रुपये|रुपए)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|bucks?\b|rupees?\b|inr\b|rs\.?|रुपये|रुपए)?\s*(?:ke\s+andar|se\s+kam|se\s+neeche|ke\s+neeche|के\s+अंदर|से\s+कम|के\s+नीचे)/gi;

const INCLUSIVE_LTE_PREFIX =
  /\b(?:within|at\s+most|up\s+to|upto|max(?:imum)?|not\s+more\s+than|no\s+more\s+than|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|bucks?\b|rupees?\b|inr\b|rs\.?)?/gi;

const INCLUSIVE_LTE_HINGLISH =
  /(?:₹|rs\.?|inr|रुपये|रुपए)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|bucks?\b|rupees?\b|inr\b|rs\.?|रुपये|रुपए)?\s*(?:tak|ke\s+budget\s+me(?:in)?|तक)/gi;

/**
 * Units that prove a matched number is a duration, distance, count, rating, or
 * spice level — NEVER a monetary budget.
 */
const NON_MONETARY_UNIT_AFTER_RE =
  /^\s*[-\s]?(?:mins?|minutes?|hrs?|hours?|secs?|seconds?|kms?|kilometers?|kilometres?|meters?|metres?|m\b|people|persons?|heads?|plates?|dishes?|items?|pieces?|pcs?|portions?|servings?|stars?|rating|rated|spice|level|मिनट|घंटे|घंटा|सेकंड|किमी|लोग|प्लेट|पीस|स्टार|स्तर)(?=\s|$|[.,!?;:])/i;

const MONETARY_CONTEXT_RE =
  /(?:₹|\brs\.?|\binr\b|\brupees?\b|\bbucks?\b|\bbudget\b|\bprice\b|\bcost\b|\bunder\s+₹|\bbelow\s+₹|रुपये|रुपए)/i;

const DURATION_NUMBER_RE =
  /(\d{1,3})\s*(?:mins?|minutes?|hrs?|hours?|मिनट|घंटे|घंटा)/gi;

function hasExplicitCurrencyUnit(match: RegExpExecArray): boolean {
  const full = match[0] ?? "";
  const unit = (match[2] ?? "").toLowerCase();
  if (/(?:₹|rs\.?|inr|रुपये|रुपए)/i.test(full)) return true;
  return /^(?:k|bucks?|rupees?|inr|rs\.?|रुपये|रुपए)$/i.test(unit);
}

function isNonMonetaryMatch(input: string, match: RegExpExecArray): boolean {
  if (hasExplicitCurrencyUnit(match)) return false;

  const afterMatch = input.slice(match.index + match[0].length);
  if (NON_MONETARY_UNIT_AFTER_RE.test(afterMatch)) return true;

  const full = match[0] ?? "";
  if (
    /\b(?:mins?|minutes?|hrs?|hours?|kms?|stars?|people|persons?|plates?)\b|मिनट|घंटे|घंटा/i.test(
      full,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Returns numeric values that appear explicitly as durations (e.g. `30` from
 * "within 30 minutes" or "30 मिनट में") so LLM-proposed budgets never confuse
 * delivery time with money.
 */
export function extractDurationNumbersFromText(text: string): Set<number> {
  const nums = new Set<number>();
  const re = new RegExp(DURATION_NUMBER_RE.source, DURATION_NUMBER_RE.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const val = Number(m[1]);
    if (Number.isInteger(val) && val > 0 && val <= 300) {
      nums.add(val);
    }
  }
  return nums;
}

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
 * Extracts ALL unambiguous explicit monetary constraints from raw user text.
 * Skips non-monetary expressions (time, distance, counts, ratings, spice).
 */
export function extractAllExplicitBudgetsFromText(
  text: string,
): NormalizedBudgetConstraint[] {
  const input = text.trim();
  if (!input) return [];

  const found: NormalizedBudgetConstraint[] = [];
  const seenSpans = new Set<string>();

  const collect = (regex: RegExp, operator: BudgetOperator) => {
    const re = new RegExp(regex.source, regex.flags);
    let match: RegExpExecArray | null;
    while ((match = re.exec(input)) !== null) {
      if (!match[1] || isNonMonetaryMatch(input, match)) continue;
      const amount = parseNumericAmount(match[1], match[2]);
      if (amount === null) continue;
      const key = `${match.index}:${match[0].length}`;
      if (seenSpans.has(key)) continue;
      // Avoid double-matching a substring already captured by a strict `<` match.
      let overlaps = false;
      for (const existing of found) {
        if (
          existing.amountInr === amount &&
          (existing.rawMatch.includes(match[0].trim()) ||
            match[0].trim().includes(existing.rawMatch))
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      seenSpans.add(key);
      found.push({
        amountInr: amount,
        operator,
        maxPriceInclusive: normalizeBudgetToInclusiveMax({ amount, operator }),
        normalized: true,
        rawMatch: match[0].trim(),
      });
    }
  };

  // Strict (<) patterns first so "under ₹300" is never reclassified as inclusive.
  collect(STRICT_LT_PREFIX, "lt");
  collect(STRICT_LT_HINGLISH, "lt");
  collect(INCLUSIVE_LTE_PREFIX, "lte");
  collect(INCLUSIVE_LTE_HINGLISH, "lte");

  return found;
}

/**
 * Deterministically extracts the primary (strictest when multiple genuine
 * monetary limits are stated) explicit budget constraint from user text.
 */
export function extractExplicitBudgetFromText(
  text: string,
): NormalizedBudgetConstraint | null {
  const all = extractAllExplicitBudgetsFromText(text);
  if (all.length === 0) return null;
  if (all.length === 1) return all[0]!;
  return all.reduce((strictest, cur) =>
    cur.maxPriceInclusive < strictest.maxPriceInclusive ? cur : strictest,
  );
}

/**
 * Reconciles an LLM-proposed budget against explicit monetary expressions in
 * the user's message.
 *
 * Critical Phase 6B fix:
 * - When user text contains one (or more) unambiguous explicit monetary
 *   constraints, ALWAYS use the grounded user-text constraint rather than an
 *   unsupported LLM-generated amount (e.g. prevents LLM hallucinating
 *   `{ amount: 29, operator: "lt" }` -> `28` or `{ amount: 3 }` from overriding
 *   `"under 300 rupees"` -> `299`).
 * - Saved profile budgets, existing conversation constraints, and approvals
 *   are enforced independently afterward in `constraints.ts` / `cart-service.ts`.
 */
export function reconcileMaxPriceWithUserText(params: {
  userMessage: string;
  llmBudget?: { amount: number; operator: BudgetOperator } | null;
  llmMaxPrice?: number | null;
}): NormalizedBudgetConstraint | null {
  const explicitBudgets = extractAllExplicitBudgetsFromText(params.userMessage);
  if (explicitBudgets.length > 0) {
    // Prefer the strictest grounded monetary constraint directly from user text.
    // Never let an unsupported LLM amount override it for the same turn/scope.
    return explicitBudgets.reduce((strictest, cur) =>
      cur.maxPriceInclusive < strictest.maxPriceInclusive ? cur : strictest,
    );
  }

  // No explicit monetary expression in user text: accept LLM budget only if
  // it does NOT echo (or off-by-one/off-by-two reduce) a stated duration number
  // when there is no monetary cue anywhere in the message.
  const durationNums = extractDurationNumbersFromText(params.userMessage);
  const hasMoneyCue = MONETARY_CONTEXT_RE.test(params.userMessage);

  const isSuspectDurationEcho = (amt: number): boolean => {
    if (hasMoneyCue || durationNums.size === 0) return false;
    for (const d of durationNums) {
      if (amt === d || amt === d - 1 || amt === d - 2) return true;
    }
    return false;
  };

  if (params.llmBudget && params.llmBudget.amount > 0) {
    const roundedAmt = Math.round(params.llmBudget.amount);
    if (isSuspectDurationEcho(roundedAmt)) return null;
    return {
      amountInr: roundedAmt,
      operator: params.llmBudget.operator,
      maxPriceInclusive: normalizeBudgetToInclusiveMax({
        amount: roundedAmt,
        operator: params.llmBudget.operator,
      }),
      normalized: true,
      rawMatch: `llm:${params.llmBudget.operator}:${roundedAmt}`,
    };
  }

  if (
    params.llmMaxPrice !== undefined &&
    params.llmMaxPrice !== null &&
    params.llmMaxPrice > 0
  ) {
    const roundedMax = Math.round(params.llmMaxPrice);
    if (isSuspectDurationEcho(roundedMax)) return null;
    return {
      amountInr: roundedMax,
      operator: "lte",
      maxPriceInclusive: roundedMax,
      normalized: true,
      rawMatch: `llm:max_price:${roundedMax}`,
    };
  }

  return null;
}

const NON_LITERAL_SEARCH_STOPWORDS = new Set([
  "spicy",
  "mild",
  "hot",
  "teekha",
  "tikha",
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
  "afternoon",
  "evening",
  "morning",
  "night",
  "something",
  "anything",
  "kuch",
  "khana",
  "option",
  "options",
  "item",
  "items",
  "please",
  "pls",
  "plz",
  "dikhao",
  "batao",
  "chahiye",
  "order",
  "find",
  "show",
  "give",
  "display",
  "suggest",
  "recommend",
  "available",
  "under",
  "below",
  "within",
  "without",
  "arriving",
  "arrives",
  "arrive",
  "delivery",
  "deliver",
  "delivered",
  "rupee",
  "rupees",
  "rs",
  "inr",
  "minute",
  "minutes",
  "min",
  "mins",
  "hour",
  "hours",
  "hr",
  "hrs",
  "bhai",
  "yaar",
  "dost",
  "bilkul",
  "nahi",
  "nahin",
  "mat",
  "ke",
  "andar",
  "tak",
  "mein",
  "se",
  "kam",
  "wala",
  "wali",
  "pehla",
  "pehle",
  "kar",
  "karo",
  "peanut",
  "peanuts",
  "groundnut",
  "groundnuts",
  "moongfali",
  "allergic",
  "allergy",
  "allergies",
  "free",
  "no",
  "not",
  "a",
  "an",
  "the",
  "for",
  "me",
  "my",
  "i",
  "im",
  "i'm",
  "am",
  "is",
  "are",
  "that",
  "this",
  "in",
  "on",
  "of",
  "to",
  "with",
  "and",
  "or",
  "some",
  "all",
  "any",
  "both",
  "can",
  "eat",
  "want",
  "need",
  "get",
  "craving",
  "near",
  "nearby",
  "open",
  "now",
  "today",
  "tonight",
  "restaurant",
  "restaurants",
]);

/**
 * Strips non-literal filter adjectives/stop-words that LLMs sometimes leak into
 * `query` or `dish_name` while preserving genuine dish, ingredient, cuisine, and
 * restaurant names.
 */
export function sanitizeFreeTextSearchQuery(
  rawQuery?: string | null,
): string | undefined {
  if (!rawQuery) return undefined;
  const cleaned = rawQuery
    .trim()
    .split(/\s+/)
    .filter((token) => {
      const bare = token.toLowerCase().replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/g, "");
      if (bare.length === 0) return false;
      return !NON_LITERAL_SEARCH_STOPWORDS.has(bare);
    })
    .join(" ")
    .trim();

  if (!cleaned || /^\d+(?:\s+\d+)*$/.test(cleaned)) return undefined;
  return cleaned;
}

export type BudgetScope = "total" | "per_item" | "per_person" | "ambiguous";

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

const PREFIX_NEGATION_RE =
  /\b(?:no|not|without|avoid|exclude|skip|allergic\s+to|allergy\s+to|allergies\s+to|intolerant\s+to|cannot\s+eat|can't\s+eat|don't\s+eat|dont\s+eat|free\s+of|bina)\b|बिना/i;

const SUFFIX_NEGATION_RE =
  /(?:\b(?:bilkul\s+nahi(?:\s+chahiye)?|nahi\s+chahiye|nahin\s+chahiye|nahi|nahin|mat(?:\s+daalna)?|allergy(?:\s+hai)?|allergies(?:\s+hain)?|se\s+allergy(?:\s+hai)?|ke\s+bina|na\s+ho)\b|बिल्कुल\s+नहीं(?:\s+चाहिए)?|नहीं\s+चाहिए|नहीं|से\s+एलर्जी(?:\s+है)?|एलर्जी(?:\s+है)?|के\s+बिना|मत)/i;

const HYPHEN_FREE_ALLERGEN_PATTERNS: Array<{
  allergen: import("@/lib/config/constants").KnownAllergen;
  regex: RegExp;
}> = [
  { allergen: "peanut", regex: /\b(?:peanuts?|groundnuts?|moongfali)[-\s]+free\b/i },
  { allergen: "tree_nut", regex: /\b(?:tree\s+nuts?|nuts?|almonds?|cashews?)[-\s]+free\b/i },
  { allergen: "dairy", regex: /\b(?:dairy|milk|lactose)[-\s]+free\b/i },
  { allergen: "soy", regex: /\b(?:soy|soya)[-\s]+free\b/i },
  { allergen: "egg", regex: /\b(?:eggs?)[-\s]+free\b/i },
  { allergen: "gluten", regex: /\b(?:gluten|wheat)[-\s]+free\b/i },
  { allergen: "shellfish", regex: /\b(?:shellfish|prawns?|shrimps?)[-\s]+free\b/i },
];

const POSITIVE_DESIRE_PREFIX_RE =
  /\b(?:i\s+want|i'd\s+like|i\s+would\s+like|give\s+me|order|find\s+me|show\s+me|get\s+me|craving|have)\b/i;

/**
 * Returns true ONLY if the given allergen is actually referenced in the user's
 * message (prevents LLM schema-enum hallucinations from silently poisoning
 * `Conversation.activeConstraints.excludedAllergens`).
 */
export function isAllergenGroundedInText(
  allergen: import("@/lib/config/constants").KnownAllergen,
  text: string,
): boolean {
  if (!text.trim()) return false;
  return ALLERGEN_EXTRACTION_PATTERNS.some(
    (entry) => entry.allergen === allergen && entry.regex.test(text),
  );
}

function addAllergensFromSpan(
  span: string,
  target: Set<import("@/lib/config/constants").KnownAllergen>,
) {
  for (const entry of ALLERGEN_EXTRACTION_PATTERNS) {
    if (entry.regex.test(span)) {
      target.add(entry.allergen);
    }
  }
}

/**
 * Deterministically extracts explicitly stated allergen exclusions from user text
 * (English, Hinglish, and Hindi Devanagari), including shared prefix/suffix
 * negation across coordinated lists such as:
 *   - "peanuts, dairy bilkul nahi" -> ["peanut", "dairy"]
 *   - "peanuts, dairy aur soy nahi chahiye" -> ["peanut", "dairy", "soy"]
 *   - "No peanuts, dairy or gluten" -> ["peanut", "dairy", "gluten"]
 *   - "मूंगफली, दूध से एलर्जी है।" -> ["peanut", "dairy"]
 *   - "मूंगफली, दूध और सोया बिल्कुल नहीं।" -> ["peanut", "dairy", "soy"]
 *   - "Peanut-free and dairy-free" -> ["peanut", "dairy"]
 * While protecting mixed positive requests:
 *   - "I want paneer, but no peanuts." -> ["peanut"]
 *   - "Chicken curry please, no dairy." -> ["dairy"]
 *   - "I want milk, but I am allergic to peanuts." -> ["peanut"]
 */
export function extractExplicitAllergensFromText(
  text: string,
): import("@/lib/config/constants").KnownAllergen[] {
  const input = text.trim();
  if (!input || !SAFETY_EXCLUSION_CONTEXT.test(input)) return [];

  const found = new Set<import("@/lib/config/constants").KnownAllergen>();

  // 1. Direct "<allergen>-free" / "<allergen> free" phrases anywhere in text.
  for (const entry of HYPHEN_FREE_ALLERGEN_PATTERNS) {
    if (entry.regex.test(input)) {
      found.add(entry.allergen);
    }
  }

  // 2. Split on strong clause boundaries (sentence enders, semicolons, contrast
  //    words like "but"/"however"/"लेकिन", or comma followed directly by a new
  //    prefix negation like ", no dairy" / ", without egg" / ", bina peanut").
  //    Notice we do NOT blindly split coordinated lists like "peanuts, dairy bilkul nahi"!
  const clauses = input.split(
    /(?:[.!?;।]+|\b(?:but|however|except|lekin|par|magar)\b|लेकिन|मगर|,\s*(?=(?:no|not|without|avoid|exclude|skip|allergic|allergy|i\s+am\s+allergic|i'm\s+allergic|bina|mat|nahi)\b|बिना|मत|नहीं|मुझे))/i,
  );

  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;

    // 2a. Prefix negation: capture coordinated allergen tail AFTER cue.
    const prefixMatch = PREFIX_NEGATION_RE.exec(clause);
    if (prefixMatch) {
      const tail = clause.slice(prefixMatch.index + prefixMatch[0].length);
      addAllergensFromSpan(tail, found);
    }

    // 2b. Suffix negation: capture coordinated allergen list BEFORE cue,
    //     stopping after any contrasting positive request verb if present.
    const suffixMatch = SUFFIX_NEGATION_RE.exec(clause);
    if (suffixMatch) {
      let head = clause.slice(0, suffixMatch.index).trim();
      // If a single clause has e.g. "I want paneer, peanuts bilkul nahi",
      // check whether a comma separates a positive food desire from the negated list.
      if (POSITIVE_DESIRE_PREFIX_RE.test(head) && head.includes(",")) {
        const lastCommaIdx = head.lastIndexOf(",");
        head = head.slice(lastCommaIdx + 1).trim();
      }
      addAllergensFromSpan(head, found);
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

export function hasNewSafetyRestriction(text: string): boolean {
  return (
    extractExplicitAllergensFromText(text).length > 0 ||
    extractExplicitDietFromText(text) !== null
  );
}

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

export function extractExplicitEtaFromText(text: string): number | null {
  const patterns = [
    /\b(?:within|under|in|less\s+than|max(?:imum)?)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i,
    /\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:ke\s+andar|mein|me|tak|max|or\s+less)\b/i,
    /(\d{1,3})\s*मिनट\s*(?:के\s+अंदर|में|तक)/,
  ];
  for (const re of patterns) {
    const match = re.exec(text);
    if (match && match[1]) {
      const mins = Number(match[1]);
      if (Number.isInteger(mins) && mins > 0 && mins <= 300) {
        return mins;
      }
    }
  }
  return null;
}

/**
 * Reliable check for whether a user message is actually Hinglish or Hindi
 * Devanagari (prevents plain English requests from receiving a Hinglish footer).
 */
export function isUserMessageHinglish(text: string): boolean {
  if (/[\u0900-\u097F]/.test(text)) return true;
  return /\b(bhai|yaar|dost|dikhao|kuch|khana|andar|pehle|pehla|pahla|pahela|dusra|doosra|teesra|tisra|wala|wali|chahiye|nahi|nahin|bilkul|karo|batao|mera|meri|mere|kaha|kaise|kitna|isko|rehne|mat|bina|se\s+kam|ke\s+andar|ke\s+neeche|mein|tak|aur|sasta|teekha|tikha|fika)\b/i.test(
    text,
  );
}
