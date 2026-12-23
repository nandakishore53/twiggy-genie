/**
 * General-purpose, deterministic recommendation relevance scoring and filtering.
 * Always runs STRICTLY AFTER hard safety constraints (diet, allergens, city,
 * open status, budget, ETA) have already been enforced.
 *
 * Never inspects Restaurant.description and never hardcodes official intent IDs.
 */

const VARIANT_SUFFIX_RE = /\s*\((?:regular|small|medium|large|special|combo|half|full|family|mini|jain|spicy|mild)\)\s*/gi;

const DISH_FAMILY_HEADS = [
  "fried rice",
  "pav bhaji",
  "pani puri",
  "bhel puri",
  "chole bhature",
  "gulab jamun",
  "ice cream",
  "butter chicken",
  "masala dosa",
  "biryani",
  "pulao",
  "khichdi",
  "rice",
  "dosa",
  "uttapam",
  "idli",
  "vada",
  "upma",
  "paratha",
  "roti",
  "naan",
  "kulcha",
  "curry",
  "korma",
  "masala",
  "tikka",
  "makhani",
  "kadai",
  "paneer",
  "dal",
  "chole",
  "rajma",
  "noodles",
  "hakka",
  "manchurian",
  "soup",
  "momos",
  "roll",
  "wrap",
  "burger",
  "pizza",
  "sandwich",
  "pasta",
  "samosa",
  "pakora",
  "chaat",
  "chikki",
  "halwa",
  "kheer",
  "cake",
  "brownie",
  "pastry",
  "thali",
] as const;

const IRRELEVANT_HEAD_STOPWORDS = new Set([
  "food",
  "dish",
  "dishes",
  "meal",
  "meals",
  "lunch",
  "dinner",
  "breakfast",
  "brunch",
  "snack",
  "snacks",
  "option",
  "options",
  "something",
  "anything",
  "please",
  "want",
  "order",
  "find",
  "show",
  "give",
  "get",
  "need",
  "have",
  "veg",
  "vegetarian",
  "nonveg",
  "jain",
  "eggetarian",
  "spicy",
  "mild",
  "light",
  "healthy",
  "nice",
  "good",
  "best",
  "tasty",
  "under",
  "below",
  "within",
  "without",
  "with",
  "no",
  "for",
  "two",
  "one",
  "three",
  "four",
  "allergic",
  "allergy",
  "free",
  "the",
  "and",
  "a",
  "an",
  "me",
  "my",
  "to",
  "of",
  "in",
  "from",
  // Cuisine & broad category labels are filtered by restaurant cuisine in /mcp,
  // never as literal dish-name tokens (so "dessert" never drops "Gulab Jamun").
  "dessert",
  "desserts",
  "sweet",
  "sweets",
  "bakery",
  "chinese",
  "indian",
  "south",
  "north",
  "italian",
  "mexican",
  "continental",
  "thai",
  "japanese",
  "mughlai",
  "starter",
  "starters",
]);

export function normalizeDishTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(VARIANT_SUFFIX_RE, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function significantTokens(raw: string): string[] {
  return normalizeDishTitle(raw)
    .split(" ")
    .filter((t) => t.length >= 2 && !IRRELEVANT_HEAD_STOPWORDS.has(t));
}

function detectHeadNoun(normalizedText: string): string | null {
  for (const head of DISH_FAMILY_HEADS) {
    const escaped = head.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(normalizedText)) {
      return head;
    }
  }
  return null;
}

/**
 * Extracts a genuine requested dish phrase from the sanitized search query or,
 * when the LLM omitted `query`, directly from explicit dish nouns in user text.
 */
export function extractRequestedDishPhrase(params: {
  userMessage: string;
  sanitizedQuery?: string;
}): string | undefined {
  if (params.sanitizedQuery && params.sanitizedQuery.trim().length > 0) {
    const qNorm = normalizeDishTitle(params.sanitizedQuery);
    if (detectHeadNoun(qNorm) || significantTokens(qNorm).length > 0) {
      return params.sanitizedQuery.trim();
    }
  }

  const lower = normalizeDishTitle(params.userMessage);
  const head = detectHeadNoun(lower);
  if (!head) return undefined;

  // Preserve leading modifier right before the head noun (e.g. "egg fried rice", "chicken biryani").
  const escaped = head.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:\\b([a-z]{3,})\\s+)?\\b(${escaped})\\b`, "i").exec(lower);
  if (m && m[1] && !IRRELEVANT_HEAD_STOPWORDS.has(m[1])) {
    return `${m[1]} ${m[2]}`;
  }
  return head;
}

export function extractRequestedPartyQuantity(userMessage: string): number {
  const lower = userMessage.toLowerCase();
  if (/\b(?:for\s+two|for\s+2|two\s+(?:people|persons|plates|portions))\b/.test(lower)) {
    return 2;
  }
  if (/\b(?:for\s+three|for\s+3)\b/.test(lower)) return 3;
  if (/\b(?:for\s+four|for\s+4)\b/.test(lower)) return 4;
  return 1;
}

export interface RelevanceScoreResult {
  score: number;
  tier:
    | "exact"
    | "variant"
    | "same_family"
    | "related_token"
    | "unrelated";
}

/**
 * Scores a candidate dish against the requested dish phrase using ONLY
 * structured dish-name metadata — never restaurant name alone (so
 * "Biryani Express 93" serving "Pav Bhaji" scores 0 for "chicken biryani").
 */
export function scoreDishRelevance(
  requestedDish: string,
  dishName: string,
): RelevanceScoreResult {
  const reqNorm = normalizeDishTitle(requestedDish);
  const dishNorm = normalizeDishTitle(dishName);

  if (!reqNorm || !dishNorm) {
    return { score: 0, tier: "unrelated" };
  }

  // Tier 1: Exact eligible dish (ignoring size/variant parentheses).
  if (reqNorm === dishNorm) {
    return { score: 100, tier: "exact" };
  }

  const reqTokens = significantTokens(reqNorm);
  const dishTokens = new Set(significantTokens(dishNorm));

  // Tier 2: All requested significant tokens appear in the dish name.
  if (reqTokens.length > 0 && reqTokens.every((t) => dishTokens.has(t))) {
    return { score: 80, tier: "variant" };
  }

  // Tier 3: Same dish family / head noun appears in the DISH name.
  const reqHead = detectHeadNoun(reqNorm);
  if (reqHead) {
    const escaped = reqHead.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(dishNorm)) {
      return { score: 60, tier: "same_family" };
    }
    // Check base family noun for compound dishes (e.g. "masala dosa" -> "dosa").
    const headParts = reqHead.split(" ");
    const baseNoun = headParts[headParts.length - 1]!;
    if (
      headParts.length > 1 &&
      baseNoun !== "rice" &&
      new RegExp(`\\b${baseNoun}\\b`, "i").test(dishNorm)
    ) {
      return { score: 60, tier: "same_family" };
    }
    // Broader rice/grain match only when both are rice-based dishes (never Peanut Chikki).
    if (reqHead === "fried rice" && /\brice\b/i.test(dishNorm) && !/\bchikki\b/i.test(dishNorm)) {
      return { score: 42, tier: "related_token" };
    }
    return { score: 0, tier: "unrelated" };
  }

  // Tier 4: Generic non-family dish query — require meaningful overlap.
  const nonIngredientOverlap = reqTokens.filter(
    (t) => dishTokens.has(t) && t !== "egg" && t !== "chicken" && t !== "veg",
  );
  if (nonIngredientOverlap.length > 0) {
    return { score: 40, tier: "related_token" };
  }

  return { score: 0, tier: "unrelated" };
}

export function rankAndFilterRelevantRecommendations<
  T extends { dishName: string; priceInr: number; etaMinutes: number; dishId: string },
>(
  requestedDish: string | undefined,
  candidates: readonly T[],
  minScore = 40,
): { items: T[]; droppedCount: number } {
  if (!requestedDish || !requestedDish.trim()) {
    return { items: [...candidates], droppedCount: 0 };
  }

  const scored = candidates
    .map((item) => ({
      item,
      rel: scoreDishRelevance(requestedDish, item.dishName),
    }))
    .filter((entry) => entry.rel.score >= minScore);

  scored.sort((a, b) => {
    if (b.rel.score !== a.rel.score) return b.rel.score - a.rel.score;
    if (a.item.priceInr !== b.item.priceInr) return a.item.priceInr - b.item.priceInr;
    if (a.item.etaMinutes !== b.item.etaMinutes) return a.item.etaMinutes - b.item.etaMinutes;
    return a.item.dishId.localeCompare(b.item.dishId);
  });

  return {
    items: scored.map((s) => s.item),
    droppedCount: candidates.length - scored.length,
  };
}
