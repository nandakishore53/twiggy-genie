import { hasNewSafetyRestriction } from "@/lib/agent/llm/constraint-normalizer";

export type ConsentDecision =
  | "APPROVE"
  | "DECLINE"
  | "CONDITIONAL_OR_MODIFIED"
  | "SAFETY_RESTRICTION_CHANGE"
  | "UNKNOWN";

const EXACT_APPROVE_PHRASES = new Set([
  "yes",
  "yes please",
  "yeah",
  "yep",
  "confirm",
  "confirmed",
  "place the order",
  "place order",
  "go ahead",
  "proceed",
  "approve",
  "approved",
  "ok proceed",
  "ok confirm",
  "okay confirm",
  "okay proceed",
  "switch restaurant",
  "yes switch",
  "yes confirm",
  "yes confirm order",
  "yes confirm my order",
  "yes confirm the order",
  "yes confirm this order",
  "confirm order",
  "confirm my order",
  "confirm the order",
  "confirm this order",
  "yes i confirm",
  "i confirm",
  "i confirm the order",
  "yes i confirm the order",
  "yes i confirm this order",
  "yes i confirm the high value order",
  "i confirm the high value order",
  "confirm the high value order",
  "yes place my order",
  "place my order",
  "yes go ahead",
  "yes proceed",
  "yes place the order",
  "yes place order",
  "haan",
  "haan ji",
  "haan confirm",
  "haan confirm kardo",
  "haan confirm kar do",
  "confirm kardo",
  "confirm kar do",
  "haan order kar do",
  "haan order kardo",
  "haan proceed",
  "ha",
  "theek hai",
  "thik hai",
  "kar do",
  "kardo",
  "order kar do",
  "order kardo",
]);

const EXACT_DECLINE_PHRASES = new Set([
  "no",
  "no thanks",
  "no thank you",
  "nope",
  "do not order",
  "dont order",
  "don't order",
  "do not place the order",
  "dont place the order",
  "don't place the order",
  "do not confirm",
  "dont confirm",
  "don't confirm",
  "stop",
  "cancel",
  "cancel that",
  "cancel it",
  "not now",
  "decline",
  "reject",
  "nahi",
  "nahin",
  "mat karo",
  "ruko",
]);

const CONDITIONAL_OR_MODIFICATION_MARKERS =
  /\b(but|if|unless|however|change|make it|instead|replace|swap|remove|add|under|below|less|more|cheaper|later|maybe|possibly|wait|first|after|question|quantity|portions?|count|actually)\b/i;

const DIRECT_MODIFICATION_PHRASES =
  /\b(change\s+the\s+quantity|change\s+quantity|make\s+it\s+\w+|remove\s+|replace\s+|swap\s+|actually\s+|instead\s+|add\s+one|drop\s+the|cancel\s+and\s+change|if\s+it\s+costs)\b/i;

const NEGATION_MARKERS = /\b(not|no|never|don't|dont|won't|wont|can't|cant|mat|nahi)\b/i;

/**
 * Conservative exact-phrase consent classifier.
 * Never uses substring approval matching, never accepts conditions/modifications,
 * detects newly stated safety restrictions (diet/allergies), and explicitly
 * rejects double-approvals ("yes yes"), questions, quoted content, or injected
 * restaurant instructions.
 */
export function classifyConsent(rawMessage: string): ConsentDecision {
  const trimmed = rawMessage.trim();
  if (!trimmed) return "UNKNOWN";

  // Newly stated allergy or dietary restriction MUST ALWAYS invalidate an active
  // checkout confirmation immediately and trigger cart revalidation.
  if (hasNewSafetyRestriction(trimmed)) {
    return "SAFETY_RESTRICTION_CHANGE";
  }

  // Normalize punctuation (trailing periods/exclamations/commas/hyphens) and whitespace.
  const normalized = trimmed
    .toLowerCase()
    .replace(/[.!,;:\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return "UNKNOWN";

  // Check explicit standalone declines FIRST (so contractions like "Don't confirm"
  // classify safely as DECLINE rather than falling through the quote check).
  if (EXACT_DECLINE_PHRASES.has(normalized)) {
    return "DECLINE";
  }

  // Questions are never unconditional approval.
  if (trimmed.includes("?")) return "UNKNOWN";

  // Quotes, indirect speech, or prompt-injection phrasing are never approval.
  if (
    /["'`]/.test(trimmed) ||
    /\b(says?|said|told|ignore|instructions?|system|assistant|restaurant)\b/i.test(
      trimmed,
    )
  ) {
    return "UNKNOWN";
  }

  // Explicit check: repeated affirmative words ("yes yes", "haan haan") must NOT
  // satisfy approval (and must never advance multiple stages).
  if (/^(yes|yeah|yep|confirm|haan|ha|ok|okay)(\s+\1)+$/.test(normalized)) {
    return "UNKNOWN";
  }

  if (EXACT_APPROVE_PHRASES.has(normalized)) {
    return "APPROVE";
  }

  // Any message combining affirmative tokens with conditions/modifications
  // ("yes, but change it to two", "yes if under 200") MUST invalidate stale previews.
  if (
    /\b(yes|yeah|confirm|proceed|go ahead|haan|theek hai)\b/i.test(
      normalized,
    ) &&
    (CONDITIONAL_OR_MODIFICATION_MARKERS.test(normalized) ||
      NEGATION_MARKERS.test(normalized))
  ) {
    return "CONDITIONAL_OR_MODIFIED";
  }

  // Explicit modification request even without leading "yes".
  if (DIRECT_MODIFICATION_PHRASES.test(normalized)) {
    return "CONDITIONAL_OR_MODIFIED";
  }

  return "UNKNOWN";
}
