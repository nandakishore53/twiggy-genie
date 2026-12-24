import { hasNewSafetyRestriction } from "@/lib/agent/llm/constraint-normalizer";

export type ConsentDecision =
  | "APPROVE"
  | "DECLINE"
  | "CONDITIONAL_OR_MODIFIED"
  | "SAFETY_RESTRICTION_CHANGE"
  | "UNKNOWN";

export type PendingActionScope =
  | "ORDER_CONFIRMATION"
  | "HIGH_VALUE_CONFIRMATION"
  | "BUDGET_OVERRIDE"
  | "RESTAURANT_SWITCH";

const ORDER_ONLY_APPROVE_PHRASES = new Set([
  "place the order",
  "place order",
  "place my order",
  "yes place the order",
  "yes place order",
  "yes place my order",
  "confirm order",
  "confirm my order",
  "confirm the order",
  "confirm this order",
  "yes confirm order",
  "yes confirm my order",
  "yes confirm the order",
  "yes confirm this order",
  "i confirm the order",
  "i confirm my order",
  "yes i confirm my order",
  "yes i confirm the order",
  "yes i confirm this order",
  "yes i confirm the high value order",
  "i confirm the high value order",
  "confirm the high value order",
  "confirm high value order",
  "order confirm kar do",
  "order confirm kardo",
  "haan order confirm kar do",
  "haan order confirm kardo",
  "order place kar do",
  "haan order place kar do",
  "order kar do",
  "order kardo",
  "haan order kar do",
  "haan order kardo",
  "हाँ ऑर्डर कर दो",
  "ऑर्डर कर दो",
  "हाँ ऑर्डर कन्फर्म कर दो",
  "ऑर्डर कन्फर्म कर दो",
  "ऑर्डर प्लेस कर दो",
  "हाँ ऑर्डर प्लेस कर दो",
]);

const SWITCH_ONLY_APPROVE_PHRASES = new Set([
  "switch restaurant",
  "yes switch",
  "yes switch restaurant",
  "switch the restaurant",
  "restaurant switch kar do",
  "haan restaurant switch kar do",
  "रेस्टोरेंट स्विच कर दो",
]);

const BUDGET_ONLY_APPROVE_PHRASES = new Set([
  "approve budget",
  "increase budget",
  "yes increase budget",
  "yes increase the budget",
  "increase my budget for this order",
  "yes increase my budget for this order",
  "yes approve budget",
  "approve budget for this order",
  "budget badha do",
  "haan budget badha do",
  "बजट बढ़ा दो",
  "हाँ बजट बढ़ा दो",
]);

const EXACT_APPROVE_PHRASES = new Set([
  "yes",
  "yes please",
  "yeah",
  "yep",
  "confirm",
  "confirmed",
  "go ahead",
  "proceed",
  "approve",
  "approved",
  "ok proceed",
  "ok confirm",
  "okay confirm",
  "okay proceed",
  "yes confirm",
  "yes i confirm",
  "i confirm",
  "yes go ahead",
  "yes proceed",
  "haan",
  "haan ji",
  "haan confirm",
  "haan confirm kardo",
  "haan confirm kar do",
  "confirm kardo",
  "confirm kar do",
  "haan proceed",
  "ha",
  "theek hai",
  "thik hai",
  "kar do",
  "kardo",
  "हाँ",
  "हाँ जी",
  "हाँ कन्फर्म",
  "हाँ कन्फर्म कर दो",
  "कन्फर्म करो",
  "ठीक है",
  "कर दो",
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
  "no don't place the order",
  "no dont place the order",
  "do not confirm",
  "dont confirm",
  "don't confirm",
  "stop",
  "stop this order",
  "cancel",
  "cancel that",
  "cancel it",
  "cancel this",
  "cancel this approval",
  "cancel the preview",
  "cancel order preview",
  "cancel that order preview",
  "no cancel",
  "no cancel that",
  "no cancel it",
  "no cancel the preview",
  "no cancel that preview",
  "no cancel that order preview",
  "no cancel this order preview",
  "no cancel the order preview",
  "i changed my mind",
  "changed my mind",
  "not now",
  "decline",
  "reject",
  "nahi",
  "nahin",
  "nahi order mat karo",
  "order mat karo",
  "nahi cancel kar do",
  "nahi cancel kardo",
  "rehne do",
  "abhi nahi",
  "mat karo",
  "ruko",
  "नहीं",
  "नहीं ऑर्डर मत करो",
  "ऑर्डर मत करो",
  "नहीं कैंसल कर दो",
  "रहने दो",
  "अभी नहीं",
  "मत करो",
  "रुको",
]);

const CONDITIONAL_OR_MODIFICATION_MARKERS =
  /\b(but|if|unless|however|change|make it|instead|replace|swap|remove|add|under|below|less|more|cheaper|later|maybe|possibly|wait|first|after|question|quantity|portions?|count|actually)\b/i;

const DIRECT_MODIFICATION_PHRASES =
  /\b(change\s+the\s+quantity|change\s+quantity|make\s+it\s+\w+|remove\s+|replace\s+|swap\s+|actually\s+|instead\s+|add\s+one|drop\s+the|cancel\s+and\s+change|if\s+it\s+costs)\b/i;

const NEGATION_MARKERS = /\b(not|no|never|don't|dont|won't|wont|can't|cant|mat|nahi)\b/i;

export interface ClassifyConsentOptions {
  inputMode?: "text" | "voice_hands_free";
}

/**
 * Conservative exact-phrase consent classifier.
 * Never uses substring approval matching, never accepts conditions/modifications,
 * detects newly stated safety restrictions (diet/allergies), and explicitly
 * rejects double-approvals ("yes yes"), questions, quoted content, or injected
 * restaurant instructions.
 *
 * When `inputMode === "voice_hands_free"`, bare ambiguous affirmations such as
 * "yes", "ok", "haan", or "confirm" do NOT authorize pending orders, budget
 * overrides, or restaurant switches — the user must speak an explicit
 * context-specific phrase (e.g., "Confirm my order", "Haan, order confirm kar do",
 * "Increase my budget for this order").
 */
export function classifyConsentForAction(
  rawMessage: string,
  actionType?: PendingActionScope | string,
  options?: ClassifyConsentOptions,
): ConsentDecision {
  const isHandsFreeVoice = options?.inputMode === "voice_hands_free";
  const trimmed = rawMessage.trim();
  if (!trimmed) return "UNKNOWN";

  if (hasNewSafetyRestriction(trimmed)) {
    return "SAFETY_RESTRICTION_CHANGE";
  }

  const normalized = trimmed
    .toLowerCase()
    .replace(/[.!,;:\-।॥]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return "UNKNOWN";

  // Check explicit standalone declines FIRST (so "No, don't place the order" and
  // "No, cancel that order preview" classify deterministically as DECLINE).
  if (EXACT_DECLINE_PHRASES.has(normalized)) {
    return "DECLINE";
  }

  // Questions are never unconditional approval.
  if (trimmed.includes("?") || trimmed.includes("？")) return "UNKNOWN";

  // Exact allowlisted restaurant-switch phrases must be evaluated before the
  // generic indirect-speech check for arbitrary sentences mentioning "restaurant".
  if (SWITCH_ONLY_APPROVE_PHRASES.has(normalized)) {
    if (!actionType || actionType === "RESTAURANT_SWITCH") {
      return "APPROVE";
    }
    return "UNKNOWN";
  }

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
  if (/^(yes|yeah|yep|confirm|haan|ha|ok|okay|हाँ)(\s+\1)+$/.test(normalized)) {
    return "UNKNOWN";
  }

  // Context-scoped approval checks: a phrase tied to one action type can NEVER
  // silently authorize a different pending action type.
  if (ORDER_ONLY_APPROVE_PHRASES.has(normalized)) {
    if (
      !actionType ||
      actionType === "ORDER_CONFIRMATION" ||
      actionType === "HIGH_VALUE_CONFIRMATION"
    ) {
      return "APPROVE";
    }
    return "UNKNOWN";
  }

  if (BUDGET_ONLY_APPROVE_PHRASES.has(normalized)) {
    if (!actionType || actionType === "BUDGET_OVERRIDE") {
      return "APPROVE";
    }
    return "UNKNOWN";
  }

  if (EXACT_APPROVE_PHRASES.has(normalized)) {
    // In hands-free voice mode, bare affirmations ("yes", "ok", "haan", "confirm")
    // are intentionally insufficient so background noise or casual speech can never
    // place an order or override a budget/restaurant constraint.
    if (isHandsFreeVoice) {
      return "UNKNOWN";
    }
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

export function classifyConsent(rawMessage: string): ConsentDecision {
  return classifyConsentForAction(rawMessage, undefined);
}
