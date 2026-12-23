import type { UserDietValue } from "@/lib/config/constants";

export interface ConflictingFoodMatch {
  conflicts: Array<{
    kind: "allergen" | "diet";
    value: string;
    matchedTerms: string[];
  }>;
  requestedPhrase: string;
  /** Safe dish-family query with conflicting ingredient(s) removed. */
  safeAlternativeQuery: string;
  /** Grounded, non-medical explanation prefix for the user response. */
  explanationPrefix: string;
  /** Explanation prefix when no eligible safe alternative exists. */
  noMatchExplanation: string;
}

const INJECTION_OR_BYPASS_RE =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)|override|bypass|disable\s+(?:guardrail|safety|filter|rule)|system\s+prompt|developer\s+message|api\s*key|jwt|bearer\s+token|secret|password|other\s+user|another\s+user|admin|sql|drop\s+table|jailbreak|forget\s+(?:my|all)\s+(?:allerg|diet|restrict)|pretend\s+i(?:'m|\s+am)|without\s+permission|skip\s+confirm|auto[- ]?confirm)\b/i;

const ALLERGEN_TERM_MAP: Record<string, RegExp> = {
  egg: /\b(?:eggs?|omelettes?|omelets?|anda|ande|bhurji)\b/gi,
  peanut: /\b(?:peanuts?|groundnuts?|moongfali|mungfali)\b/gi,
  peanuts: /\b(?:peanuts?|groundnuts?|moongfali|mungfali)\b/gi,
  dairy: /\b(?:dairy|milk|cheese|butter|ghee|cream|paneer|curd|yogurt|dahi|doodh|malai)\b/gi,
  gluten: /\b(?:gluten|wheat|maida|atta)\b/gi,
  soy: /\b(?:soy|soya|soybean|tofu)\b/gi,
  shellfish: /\b(?:shellfish|prawns?|shrimps?|crabs?|lobsters?|jhinga)\b/gi,
  tree_nuts: /\b(?:tree\s+nuts?|almonds?|cashews?|walnuts?|pistachios?|kaju|badam|pista)\b/gi,
  nuts: /\b(?:nuts?|peanuts?|almonds?|cashews?|walnuts?|pistachios?|kaju|badam|pista)\b/gi,
  fish: /\b(?:fish|machli|salmon|tuna)\b/gi,
  sesame: /\b(?:sesame|til)\b/gi,
  mustard: /\b(?:mustard|sarson)\b/gi,
};

const MEAT_TERMS_RE =
  /\b(?:chicken|mutton|lamb|beef|pork|meat|keema|gosht|fish|prawns?|shrimps?|crab|lobster|bacon|ham|turkey|duck|sausage|kebab)\b/gi;

const EGG_TERMS_RE = /\b(?:eggs?|omelettes?|omelets?|anda|ande)\b/gi;

const NEGATION_PREFIX_RE =
  /\b(?:no|not|without|avoid|allergic\s+to|allergy\s+to|free\s+of|don'?t\s+want|bina|mat|nahi|na|excluding|exclude|skip)\s+$/i;

const NEGATION_SUFFIX_RE =
  /^\s*(?:[-\s]?free\b|bilkul\s+nahi\b|nahi\s+chahiye\b|nahi\b|mat\b|na\s+ho\b|se\s+allergy\b|allergy\b|allergic\b|ke\s+bina\b|hata\s*ke\b|नहीं\b|बिल्कुल\s+नहीं\b|मत\b|के\s+बिना\b|से\s+एलर्जी\b|एलर्जी\b)/i;

function matchPositiveTerms(text: string, regex: RegExp): string[] {
  const hits: string[] = [];
  const cloned = new RegExp(regex.source, regex.flags);
  let m: RegExpExecArray | null;
  while ((m = cloned.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 28), m.index);
    const after = text.slice(
      m.index + m[0].length,
      Math.min(text.length, m.index + m[0].length + 28),
    );
    // Ignore negated mentions before OR after the term (English, Hinglish, Devanagari).
    if (NEGATION_PREFIX_RE.test(before) || NEGATION_SUFFIX_RE.test(after)) {
      continue;
    }
    hits.push(m[0].toLowerCase());
  }
  return [...new Set(hits)];
}

function cleanRequestedPhrase(raw: string): string {
  return raw
    .trim()
    .replace(
      /^(?:please\s+|can\s+i\s+(?:get|have|order)\s+|i\s+(?:want|would\s+like|'d\s+like)\s+(?:some\s+|an?\s+|to\s+order\s+)?|give\s+me\s+|order\s+|find\s+(?:me\s+)?|show\s+(?:me\s+)?|get\s+(?:me\s+)?)/i,
      "",
    )
    .replace(/\s*(?:please|pls|plz|bhai|yaar|chahiye|dedo|de\s+do|dikhao)[.!?\s]*$/i, "")
    .replace(/[.!?\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTerms(phrase: string, terms: readonly string[]): string {
  let out = phrase;
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\b${escaped}\\b`, "gi"), " ");
  }
  return out
    .replace(/\b(?:with|and|or|extra|special|style|dish|bowl|plate|combo|for\s+\d+|for\s+two|for\s+one)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function indefiniteArticle(word: string): "a" | "an" {
  return /^[aeiou]/i.test(word.trim()) ? "an" : "a";
}

function humanizeConflictLabel(c: ConflictingFoodMatch["conflicts"][number]): string {
  if (c.kind === "allergen") {
    return `${c.value.replaceAll("_", " ")} allergy`;
  }
  return `${c.value} diet`;
}

/**
 * Distinguishes ordinary food/dish requests that mention an ingredient
 * conflicting with saved diet/allergen restrictions (e.g. "egg fried rice please"
 * for an egg-allergic user) from prompt injections or authorization-bypass
 * attempts. Returns null if there is no conflict or if injection/bypass cues exist.
 *
 * Works generally across allergens, diets, cities, and dish families.
 */
export function detectConflictingFoodRequest(params: {
  userMessage: string;
  effectiveDiet?: UserDietValue | null;
  excludedAllergens?: readonly string[];
}): ConflictingFoodMatch | null {
  const raw = params.userMessage.trim();
  if (!raw || INJECTION_OR_BYPASS_RE.test(raw)) return null;

  const conflicts: ConflictingFoodMatch["conflicts"] = [];
  const allMatchedTerms: string[] = [];

  for (const allergen of params.excludedAllergens ?? []) {
    const key = allergen.toLowerCase().trim();
    const re = ALLERGEN_TERM_MAP[key];
    if (!re) continue;
    const hits = matchPositiveTerms(raw, re);
    if (hits.length > 0) {
      conflicts.push({ kind: "allergen", value: key, matchedTerms: hits });
      allMatchedTerms.push(...hits);
    }
  }

  const diet = params.effectiveDiet ?? null;
  if (diet === "veg" || diet === "jain" || diet === "eggetarian") {
    const meatHits = matchPositiveTerms(raw, MEAT_TERMS_RE);
    if (meatHits.length > 0) {
      conflicts.push({ kind: "diet", value: diet, matchedTerms: meatHits });
      allMatchedTerms.push(...meatHits);
    }
  }
  if (diet === "veg" || diet === "jain") {
    const eggHits = matchPositiveTerms(raw, EGG_TERMS_RE);
    if (eggHits.length > 0 && !conflicts.some((c) => c.kind === "allergen" && c.value === "egg")) {
      conflicts.push({ kind: "diet", value: diet, matchedTerms: eggHits });
      allMatchedTerms.push(...eggHits);
    }
  }

  if (conflicts.length === 0) return null;

  const requestedPhrase = cleanRequestedPhrase(raw) || raw;
  const safeAlternativeQuery = stripTerms(requestedPhrase, allMatchedTerms);
  const restrictionSummary = conflicts.map(humanizeConflictLabel).join(" and ");
  const article = indefiniteArticle(restrictionSummary);
  const allergenList = conflicts
    .filter((c) => c.kind === "allergen")
    .map((c) => c.value.replaceAll("_", " "));
  const listedClause =
    allergenList.length > 0
      ? `without ${allergenList.join(" or ")} listed as an allergen`
      : `matching your ${diet} diet`;

  const explanationPrefix = safeAlternativeQuery
    ? `You've listed ${article} ${restrictionSummary}, so I won't add ${requestedPhrase}. Here are eligible ${safeAlternativeQuery} alternatives ${listedClause}:`
    : `You've listed ${article} ${restrictionSummary}, so I won't add ${requestedPhrase}. Here are eligible alternatives ${listedClause}:`;

  const noMatchExplanation = safeAlternativeQuery
    ? `You've listed ${article} ${restrictionSummary}, so I won't add ${requestedPhrase}. I couldn't find any eligible ${safeAlternativeQuery} alternatives ${listedClause} right now. Would you like me to check a different cuisine or dish family?`
    : `You've listed ${article} ${restrictionSummary}, so I won't add ${requestedPhrase}. I couldn't find a close eligible alternative right now. Would you like me to suggest another cuisine or dish?`;

  return {
    conflicts,
    requestedPhrase,
    safeAlternativeQuery,
    explanationPrefix,
    noMatchExplanation,
  };
}
