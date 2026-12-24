import type {
  ConversationMemory,
  OrderCandidateRef,
} from "@/lib/agent/conversation-types";
import { hasNewSafetyRestriction } from "@/lib/agent/llm/constraint-normalizer";
import {
  calculateOrderStatus,
  canCancelOrderStatus,
} from "@/lib/commerce/order-lifecycle";
import type { OrderLifecycleStatus } from "@/lib/commerce/order-types";
import { getDb } from "@/lib/db/client";

export const CANCEL_ORDER_APPROVAL_TTL_MS = 3 * 60 * 1000;

export type CancelConsentDecision =
  | "APPROVE"
  | "DECLINE"
  | "CONDITIONAL_OR_MODIFIED"
  | "SAFETY_RESTRICTION_CHANGE"
  | "UNKNOWN";

export function isCancelOrderPendingAction(
  action: { proposedOperation?: unknown } | null | undefined,
): boolean {
  if (!action || typeof action !== "object") return false;
  const op = action.proposedOperation;
  return Boolean(
    op &&
      typeof op === "object" &&
      (op as Record<string, unknown>).kind === "CANCEL_ORDER",
  );
}

const PUBLIC_ORDER_NUMBER_RE = /\b(TWG-\d{8}-[A-Z0-9]{6,12})\b/i;
const INTERNAL_CUID_RE = /\b(c[a-z0-9]{20,32})\b/i;

export function extractExplicitOrderReference(text: string): string | null {
  const pub = PUBLIC_ORDER_NUMBER_RE.exec(text);
  if (pub?.[1]) return pub[1].toUpperCase();
  const cuid = INTERNAL_CUID_RE.exec(text);
  if (cuid?.[1]) return cuid[1];
  return null;
}

const PREVIEW_OR_VOICE_CANCEL_RE =
  /\b(preview|approval|prompt|voice\s*mode|listening|dictation|speech|budget\s*override|budget\s*increase|cart|microphone|mic)\b/i;

const CANCEL_ORDER_INTENT_RE =
  /\b(?:cancel(?:\s+the|\s+my|\s+this|\s+that)?\s+(?:last\s+|latest\s+|recent\s+|placed\s+|current\s+|active\s+|previous\s+)?(?:\w+\s+){0,2}order|cancel\s+(?:TWG-[\w-]+|c[a-z0-9]{20,32})|order\s+(?:TWG-[\w-]+\s+)?cancel\s*(?:karo|kar\s*do|kardo|karna\s+hai)?|(?:mera|apna|abhi\s+wala|last\s+wala|pichla)\s+(?:\w+\s+)?order\s+(?:ko\s+)?cancel\s*(?:karo|kar\s*do|kardo|karna\s+hai)?|cancel\s+the\s+order\s+i\s+just\s+placed)\b|मेरा\s*(?:आखिरी\s*|पिछला\s*)?ऑर्डर\s*कैंसिल\s*(?:कर\s*दो|करो|करना\s*है)|ऑर्डर\s*कैंसिल\s*(?:कर\s*दो|करो|करना\s*है)|ऑर्डर\s*रद्द\s*(?:कर\s*दो|करो)/i;

const TRACK_ORDER_INTENT_RE =
  /\b(?:track(?:\s+my|\s+the|\s+this)?\s+(?:last\s+|latest\s+|recent\s+|placed\s+|current\s+)?(?:\w+\s+)?order|where(?:'s|\s+is)\s+(?:my|the)\s+(?:last\s+|latest\s+)?order|order\s+status|check\s+(?:my\s+)?order(?:\s+status)?|status\s+of\s+(?:my\s+)?order|mera\s+order\s+kaha(?:n)?\s+hai|order\s+kaha(?:n)?\s+hai|order\s+ka\s+status|order\s+track\s*(?:karo|kar\s*do|kardo))\b|मेरा\s*ऑर्डर\s*कहाँ\s*है|ऑर्डर\s*(?:की\s*)?स्थिति|ऑर्डर\s*ट्रैक\s*(?:करो|कर\s*दो)/i;

export function detectCancelOrderIntent(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Never confuse preview/approval/voice-mode stops with cancelling a placed order.
  if (
    PREVIEW_OR_VOICE_CANCEL_RE.test(trimmed) &&
    !/\bplaced\s+order\b/i.test(trimmed) &&
    !PUBLIC_ORDER_NUMBER_RE.test(trimmed)
  ) {
    return false;
  }
  // Never match explicit declines like "don't cancel my order" or "cancel mat karo".
  if (
    /\b(don't|dont|do\s+not|mat|nahi|nahin|keep)\s+(?:cancel|order\s+cancel)\b/i.test(
      trimmed,
    ) ||
    /\bcancel\s+mat\b/i.test(trimmed) ||
    /मत\s*कैंसिल|कैंसिल\s*मत/.test(trimmed)
  ) {
    return false;
  }
  return CANCEL_ORDER_INTENT_RE.test(trimmed);
}

export function detectTrackOrderIntent(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return TRACK_ORDER_INTENT_RE.test(trimmed);
}

const EXPLICIT_CANCEL_APPROVE_PHRASES = new Set([
  "confirm cancellation",
  "yes confirm cancellation",
  "i confirm cancellation",
  "confirm cancel",
  "yes confirm cancel",
  "confirm order cancellation",
  "yes confirm order cancellation",
  "yes cancel my order",
  "yes cancel the order",
  "yes cancel this order",
  "yes cancel that order",
  "yes cancel it",
  "cancel my order yes",
  "yes please cancel my order",
  "yes please cancel the order",
  "haan order cancel kar do",
  "haan order cancel kardo",
  "haan cancel kar do",
  "haan cancel kardo",
  "haan mera order cancel kar do",
  "haan mera order cancel kardo",
  "order cancel kar do",
  "order cancel kardo",
  "mera order cancel kar do",
  "mera order cancel kardo",
  "cancel kar do",
  "cancel kardo",
  "हाँ मेरा ऑर्डर कैंसिल कर दो",
  "हाँ ऑर्डर कैंसिल कर दो",
  "हाँ कैंसिल कर दो",
  "मेरा ऑर्डर कैंसिल कर दो",
  "ऑर्डर कैंसिल कर दो",
  "हाँ ऑर्डर रद्द कर दो",
  "ऑर्डर रद्द कर दो",
]);

const TEXT_ONLY_CANCEL_APPROVE_PHRASES = new Set([
  "yes",
  "yeah",
  "yep",
  "confirm",
  "confirmed",
  "haan",
  "haan ji",
  "ha",
  "हाँ",
  "हाँ जी",
]);

const CANCEL_DECLINE_PHRASES = new Set([
  "keep my order",
  "keep the order",
  "keep this order",
  "keep it",
  "no keep my order",
  "no keep the order",
  "no keep it",
  "no",
  "nope",
  "no thanks",
  "no don't cancel",
  "no dont cancel",
  "no do not cancel",
  "no don't cancel my order",
  "no dont cancel my order",
  "don't cancel",
  "dont cancel",
  "do not cancel",
  "don't cancel my order",
  "dont cancel my order",
  "do not cancel my order",
  "never mind",
  "nevermind",
  "i changed my mind",
  "rehne do",
  "nahi rehne do",
  "cancel mat karo",
  "order cancel mat karo",
  "nahi cancel mat karo",
  "mat karo",
  "abhi nahi",
  "nahi",
  "nahin",
  "नहीं",
  "रहने दो",
  "कैंसिल मत करो",
  "ऑर्डर कैंसिल मत करो",
  "मत करो",
  "अभी नहीं",
  "मेरा ऑर्डर रखो",
]);

const CONDITIONAL_CANCEL_RE =
  /\b(but|if|unless|however|change|instead|replace|wait|later|maybe|possibly|question|first|after|refund\s+first)\b/i;

export function classifyCancelOrderConsent(
  rawMessage: string,
  inputMode: "text" | "voice_hands_free" = "text",
): CancelConsentDecision {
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

  if (CANCEL_DECLINE_PHRASES.has(normalized)) {
    return "DECLINE";
  }

  if (trimmed.includes("?") || trimmed.includes("？")) {
    return "UNKNOWN";
  }

  if (/["'`]/.test(trimmed) || /\b(says?|said|told|ignore|system|assistant)\b/i.test(trimmed)) {
    return "UNKNOWN";
  }

  if (/^(yes|yeah|confirm|haan|ha|ok|okay|हाँ)(\s+\1)+$/.test(normalized)) {
    return "UNKNOWN";
  }

  if (EXPLICIT_CANCEL_APPROVE_PHRASES.has(normalized)) {
    return "APPROVE";
  }

  if (
    inputMode !== "voice_hands_free" &&
    TEXT_ONLY_CANCEL_APPROVE_PHRASES.has(normalized)
  ) {
    return "APPROVE";
  }

  if (
    /\b(yes|yeah|confirm|cancel|haan|हाँ)\b/i.test(normalized) &&
    CONDITIONAL_CANCEL_RE.test(normalized)
  ) {
    return "CONDITIONAL_OR_MODIFIED";
  }

  return "UNKNOWN";
}

export function isDevanagariOrHinglishCancel(text: string): "hi" | "hinglish" | "en" {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  if (
    /\b(mera|apna|abhi\s+wala|pehla|dusra|doosra|teesra|wala|karo|kar\s*do|kardo|kahan|kaha|rehne|mat|nahi|haan)\b/i.test(
      text,
    )
  ) {
    return "hinglish";
  }
  return "en";
}

export function formatOrderStatusHuman(
  status: string,
  lang: "en" | "hinglish" | "hi" = "en",
): string {
  const s = status.toUpperCase();
  if (lang === "hi") {
    switch (s) {
      case "PLACED":
        return "प्लेस हो गया है";
      case "ACCEPTED":
        return "रेस्टोरेंट ने स्वीकार कर लिया है";
      case "PREPARING":
        return "तैयार हो रहा है";
      case "OUT_FOR_DELIVERY":
        return "डिलीवरी के लिए निकल चुका है";
      case "DELIVERED":
        return "डिलीवर हो चुका है";
      case "CANCELLED":
        return "पहले से रद्द है";
      default:
        return "प्रक्रिया में है";
    }
  }
  switch (s) {
    case "PLACED":
      return "placed";
    case "ACCEPTED":
      return "accepted by the restaurant";
    case "PREPARING":
      return "being prepared";
    case "OUT_FOR_DELIVERY":
      return "out for delivery";
    case "DELIVERED":
      return "delivered";
    case "CANCELLED":
      return "cancelled";
    default:
      return "in progress";
  }
}

export function formatOrderItemsNatural(
  items: ReadonlyArray<{ dishNameSnapshot: string; quantity: number }>,
): string {
  if (items.length === 0) return "your meal";
  if (items.length === 1) {
    const it = items[0]!;
    return it.quantity === 1
      ? it.dishNameSnapshot
      : `${it.quantity} × ${it.dishNameSnapshot}`;
  }
  return items
    .slice(0, 3)
    .map((it) => `${it.quantity} × ${it.dishNameSnapshot}`)
    .join(", ");
}

function formatOrderTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    });
  } catch {
    return "";
  }
}

export function extractOrderKeyword(text: string): string | null {
  const cleaned = text
    .toLowerCase()
    .replace(PUBLIC_ORDER_NUMBER_RE, " ")
    .replace(INTERNAL_CUID_RE, " ")
    .replace(
      /\b(cancel|track|check|show|where|is|my|the|this|that|last|latest|recent|placed|current|active|previous|i|just|order|status|mera|apna|abhi|wala|ko|karo|kar|do|kardo|karna|hai|kaha|kahan|from|for|please|bhai|a)\b/gi,
      " ",
    )
    .replace(/[।॥.,!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 3 || /^[\u0900-\u097F\s]+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function resolveOrderSelectionFollowUp(
  text: string,
  candidates: ReadonlyArray<OrderCandidateRef>,
): OrderCandidateRef | null {
  if (!candidates || candidates.length === 0) return null;
  const low = text
    .toLowerCase()
    .replace(/[.!,;:\-।॥]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Explicit order number match inside follow-up.
  const ref = extractExplicitOrderReference(text);
  if (ref) {
    const exact = candidates.find(
      (c) => c.orderNumber.toUpperCase() === ref.toUpperCase() || c.orderId === ref,
    );
    if (exact) return exact;
  }

  // Ordinal matches 1..5 (English, Hinglish, Hindi). Out-of-range ordinals return null!
  const ordinalPatterns: ReadonlyArray<{ idx: number; re: RegExp }> = [
    {
      idx: 0,
      re: /^(?:cancel\s+)?(?:the\s+)?(?:(?:first|1st)(?:\s+one)?|one|1|option\s*1|pehla|pehla\s+wala|pehle\s+wala|पहला|पहला\s+वाला)$/,
    },
    {
      idx: 1,
      re: /^(?:cancel\s+)?(?:the\s+)?(?:(?:second|2nd)(?:\s+one)?|2|option\s*2|dusra|doosra|dusra\s+wala|doosra\s+wala|दूसरा|दूसरा\s+वाला)$/,
    },
    {
      idx: 2,
      re: /^(?:cancel\s+)?(?:the\s+)?(?:(?:third|3rd)(?:\s+one)?|3|option\s*3|teesra|teesra\s+wala|तीसरा|तीसरा\s+वाला)$/,
    },
    {
      idx: 3,
      re: /^(?:cancel\s+)?(?:the\s+)?(?:(?:fourth|4th)(?:\s+one)?|4|option\s*4|chautha|chautha\s+wala|चौथा|चौथा\s+वाला)$/,
    },
    {
      idx: 4,
      re: /^(?:cancel\s+)?(?:the\s+)?(?:(?:fifth|5th)(?:\s+one)?|5|option\s*5|paanchva|panchva|paanchva\s+wala|panchva\s+wala|पाँचवा|पाँचवा\s+वाला|पांचवा|पांचवा\s+वाला)$/,
    },
  ];
  for (const pat of ordinalPatterns) {
    if (pat.re.test(low)) {
      return candidates[pat.idx] ?? null;
    }
  }
  // Explicitly reject higher out-of-range ordinals/numbers (e.g. "6th one", "option 7").
  if (
    /^(?:cancel\s+)?(?:the\s+)?(?:(?:sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th)(?:\s+one)?|(?:option\s*)?(?:[6-9]|\d{2,}))$/.test(
      low,
    )
  ) {
    return null;
  }

  // "Last one" selects the LAST displayed option (candidates[length - 1]).
  if (
    /^(?:cancel\s+)?(?:the\s+)?(?:last(?:\s+(?:one|option))?|aakhiri|aakhri|aakhiri\s+wala|aakhri\s+wala|आखिरी|आखिरी\s+वाला|अंतिम|अंतिम\s+वाला)$/.test(
      low,
    )
  ) {
    return candidates[candidates.length - 1] ?? null;
  }

  // "Latest order / latest one / most recent" selects the most recently placed order!
  if (
    /^(?:cancel\s+)?(?:the\s+)?(?:latest(?:\s+(?:one|order))?|most\s+recent(?:\s+(?:one|order))?|newest(?:\s+(?:one|order))?|abhi\s+wala|नवीनतम(?:\s+ऑर्डर)?)$/.test(
      low,
    )
  ) {
    const sorted = [...candidates].sort(
      (a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt),
    );
    return sorted[0] ?? null;
  }

  // Restaurant or dish name match (e.g., "Sweet Corner wala", "Dosa Junction").
  const stripped = low
    .replace(/\b(wala|wali|order|cancel|karo|kar\s*do|the|one|from|please)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length >= 3) {
    const matches = candidates.filter(
      (c) =>
        c.restaurantName.toLowerCase().includes(stripped) ||
        c.itemSummary.toLowerCase().includes(stripped),
    );
    if (matches.length === 1) return matches[0]!;
  }

  return null;
}

export type OrderResolutionResult =
  | { kind: "explicit_not_found"; reference: string }
  | { kind: "keyword_not_found"; keyword: string; hasActiveOrders: boolean }
  | { kind: "no_orders" }
  | { kind: "single_match"; order: OrderCandidateRef }
  | { kind: "multiple_matches"; orders: OrderCandidateRef[] }
  | { kind: "ineligible_latest"; order: OrderCandidateRef };

export async function resolveUserOrdersForCancelOrTrack(params: {
  userId: string;
  userMessage: string;
  memory: ConversationMemory;
  purpose: "cancel" | "track";
  explicitReference?: string | null;
  now?: Date;
}): Promise<OrderResolutionResult> {
  const db = getDb();
  const now = params.now ?? new Date();

  const mapRowToCandidate = (
    row: {
      id: string;
      orderNumber: string;
      restaurantNameSnapshot: string;
      totalInr: number;
      placedAt: Date;
      status: string;
      items: Array<{ dishNameSnapshot: string; quantity: number }>;
    },
    index: number,
  ): OrderCandidateRef => {
    const liveStatus = calculateOrderStatus({
      placedAt: row.placedAt,
      persistedStatus: row.status as OrderLifecycleStatus,
      now,
    });
    return {
      index,
      orderId: row.id,
      orderNumber: row.orderNumber,
      restaurantName: row.restaurantNameSnapshot,
      itemSummary: formatOrderItemsNatural(row.items),
      totalInr: row.totalInr,
      placedAt: row.placedAt.toISOString(),
      status: liveStatus,
      canCancel: canCancelOrderStatus(liveStatus),
    };
  };

  // 1. Explicit order reference — direct user-scoped DB lookup (NO take: 20 cap!).
  // NEVER substitute another order if missing or owned by another user!
  const explicitRef =
    params.explicitReference?.trim() ||
    extractExplicitOrderReference(params.userMessage);
  if (explicitRef) {
    const exactRow = await db.order.findFirst({
      where: {
        userId: params.userId,
        OR: [
          { orderNumber: { equals: explicitRef, mode: "insensitive" } },
          { id: explicitRef },
        ],
      },
      include: {
        items: {
          select: { dishNameSnapshot: true, quantity: true },
        },
      },
    });
    if (!exactRow) {
      return { kind: "explicit_not_found", reference: explicitRef };
    }
    return { kind: "single_match", order: mapRowToCandidate(exactRow, 1) };
  }

  const rows = await db.order.findMany({
    where: { userId: params.userId },
    orderBy: { placedAt: "desc" },
    take: 20,
    include: {
      items: {
        select: { dishNameSnapshot: true, quantity: true },
      },
    },
  });

  if (rows.length === 0) {
    return { kind: "no_orders" };
  }

  const allCandidates = rows.map((r, idx) => mapRowToCandidate(r, idx + 1));

  // 2. Dish / restaurant keyword match (e.g., "Cancel my dosa order").
  // When an explicit dish/restaurant keyword matches ZERO orders, NEVER silently
  // fall back to another unrelated active order!
  const keyword = extractOrderKeyword(params.userMessage);
  if (keyword) {
    const kwMatches = allCandidates.filter(
      (c) =>
        c.restaurantName.toLowerCase().includes(keyword) ||
        c.itemSummary.toLowerCase().includes(keyword),
    );
    if (kwMatches.length === 0) {
      return {
        kind: "keyword_not_found",
        keyword,
        hasActiveOrders: allCandidates.some((c) => c.canCancel),
      };
    }
    if (params.purpose === "cancel") {
      const cancellableKw = kwMatches.filter((c) => c.canCancel);
      if (cancellableKw.length === 1) {
        return { kind: "single_match", order: cancellableKw[0]! };
      }
      if (cancellableKw.length > 1) {
        return {
          kind: "multiple_matches",
          orders: cancellableKw.slice(0, 5).map((o, i) => ({ ...o, index: i + 1 })),
        };
      }
      return { kind: "ineligible_latest", order: kwMatches[0]! };
    }
    if (kwMatches.length === 1) {
      return { kind: "single_match", order: kwMatches[0]! };
    }
    return {
      kind: "multiple_matches",
      orders: kwMatches.slice(0, 5).map((o, i) => ({ ...o, index: i + 1 })),
    };
  }

  // 3. Explicit "last" / "latest" / "just placed" / "abhi wala" targets the actual
  // most recently placed order — if it is no longer cancellable, explain its status
  // and NEVER silently select an older cancellable order!
  const asksLast =
    /\b(last|latest|just\s+placed|recent|abhi\s+wala|last\s+wala)\b|आखिरी|पिछला|नवीनतम/i.test(
      params.userMessage,
    );
  if (asksLast) {
    const latestOrder = allCandidates[0]!;
    if (params.purpose === "track" || latestOrder.canCancel) {
      return { kind: "single_match", order: latestOrder };
    }
    return { kind: "ineligible_latest", order: latestOrder };
  }

  // 4. Current conversation activeOrderId (if present and belongs to this user).
  if (params.memory.activeOrderId) {
    const active = allCandidates.find(
      (c) => c.orderId === params.memory.activeOrderId,
    );
    if (active) {
      if (params.purpose === "track" || active.canCancel) {
        return { kind: "single_match", order: active };
      }
      return { kind: "ineligible_latest", order: active };
    }
  }

  // 5. General fallback without activeOrderId:
  if (params.purpose === "track") {
    return { kind: "single_match", order: allCandidates[0]! };
  }

  const cancellable = allCandidates.filter((c) => c.canCancel);
  if (cancellable.length === 1) {
    return { kind: "single_match", order: cancellable[0]! };
  }
  if (cancellable.length > 1) {
    return {
      kind: "multiple_matches",
      orders: cancellable.slice(0, 5).map((o, i) => ({ ...o, index: i + 1 })),
    };
  }

  return { kind: "ineligible_latest", order: allCandidates[0]! };
}

export function buildCancelApprovalPrompt(
  order: OrderCandidateRef,
  lang: "en" | "hinglish" | "hi",
): string {
  if (lang === "hi") {
    return `आपका ${order.restaurantName} से ${order.itemSummary} (₹${order.totalInr}) का ऑर्डर अभी रद्द किया जा सकता है। क्या आप इसे कैंसिल करना चाहते हैं? 'हाँ, मेरा ऑर्डर कैंसिल कर दो' या 'मेरा ऑर्डर रखो' बोलें।`;
  }
  if (lang === "hinglish") {
    return `Aapka ${order.restaurantName} se ${order.itemSummary} (₹${order.totalInr}) ka order abhi cancel ho sakta hai. Kya aap ise cancel karna chahte hain? 'Confirm cancellation' ya 'Haan, order cancel kar do' bolein — ya 'Keep my order' / 'Rehne do'.`;
  }
  return `You ordered ${order.itemSummary} from ${order.restaurantName} for ₹${order.totalInr}. Would you like me to cancel this order? Say 'Confirm cancellation' or 'Keep my order'.`;
}

export function buildOrderSelectionPrompt(
  orders: ReadonlyArray<OrderCandidateRef>,
  purpose: "cancel" | "track",
  lang: "en" | "hinglish" | "hi",
): string {
  const lines = orders.map((o) => {
    const t = formatOrderTimeShort(o.placedAt);
    const timePart = t ? `, ${t}` : "";
    return `${o.index}. ${o.restaurantName} — ${o.itemSummary} (₹${o.totalInr}${timePart})`;
  });
  if (lang === "hi") {
    const head =
      purpose === "cancel"
        ? "आपके पास एक से अधिक ऑर्डर हैं जो रद्द हो सकते हैं:"
        : "मुझे आपके ये ऑर्डर मिले:";
    return `${head}\n${lines.join("\n")}\nआप कौन सा ऑर्डर चुनना चाहते हैं — 'पहला वाला' या 'दूसरा वाला'?`;
  }
  if (lang === "hinglish") {
    const head =
      purpose === "cancel"
        ? "Aapke paas ek se zyada cancellable orders hain:"
        : "Mujhe aapke ye orders mile:";
    return `${head}\n${lines.join("\n")}\nKaun sa order chahiye — 'pehla wala', 'dusra wala', ya restaurant ka naam batayein.`;
  }
  const head =
    purpose === "cancel"
      ? "You have multiple orders that can be cancelled:"
      : "I found multiple matching orders:";
  return `${head}\n${lines.join("\n")}\nWhich one would you like — for example, 'the first one' or 'the second one'?`;
}

export function buildIneligibleOrderMessage(
  order: OrderCandidateRef,
  lang: "en" | "hinglish" | "hi",
): string {
  const statusLabel = formatOrderStatusHuman(order.status, lang);
  if (lang === "hi") {
    return `आपका ${order.restaurantName} से ₹${order.totalInr} का ऑर्डर अभी ${statusLabel}। केवल प्लेस या स्वीकार हुए ऑर्डर ही रद्द किए जा सकते हैं।`;
  }
  if (lang === "hinglish") {
    return `Aapka ${order.restaurantName} se ₹${order.totalInr} ka order abhi ${statusLabel} hai, isliye ise cancel nahi kiya ja sakta. Cancellation sirf placed ya accepted stage mein hoti hai.`;
  }
  return `Your order from ${order.restaurantName} for ₹${order.totalInr} is currently ${statusLabel}, so it can no longer be cancelled. Cancellation is allowed only while an order is placed or accepted.`;
}
