import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import type { SpeechLang } from "@/hooks/use-speech-recognition";

const INTERNAL_OR_EXCEPTION_RE =
  /^\s*[\[{]|\b(?:PrismaClient|ECONNREFUSED|ETIMEDOUT|SyntaxError|TypeError|ReferenceError|RangeError|UnhandledPromise|stack\s*trace)\b|\bat\s+[A-Za-z0-9_.]+\s+\([^)]+:\d+:\d+\)/i;

const PROMPT_INJECTION_LINE_RE =
  /\b(?:ignore\s+(?:all\s+)?previous|system\s+prompt|developer\s+message|reveal\s+(?:your\s+)?(?:api\s*key|secret|token))\b/i;

/**
 * Conservatively redacts sensitive, internal, or untrusted patterns before
 * text-to-speech fallback. Note: this is best-effort defense in depth for
 * fallback prose — primary spoken output always uses trusted allowlisted
 * structured templates below.
 */
export function sanitizeSpokenText(raw: string, lang: SpeechLang = "en-IN"): string {
  const genericFallback =
    lang === "hi-IN"
      ? "यहाँ आपके लिए एक नया जवाब है। कृपया स्क्रीन पर विवरण देखें।"
      : "I have an update for you. Please review the details on screen.";

  if (!raw || typeof raw !== "string") return "";

  if (INTERNAL_OR_EXCEPTION_RE.test(raw)) {
    return genericFallback;
  }

  // Filter out any line resembling embedded instructions.
  const safeLines = raw
    .split(/\r?\n/)
    .filter((line) => !PROMPT_INJECTION_LINE_RE.test(line));
  if (safeLines.length === 0) return genericFallback;

  const cleaned = safeLines
    .join(" ")
    .replace(/Bearer\s+\S+/gi, "")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "")
    .replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{16,}|gsk_[0-9A-Za-z_-]{16,}|npg_[0-9A-Za-z]{10,})\b/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/\bTWG-\d{8}-[A-F0-9]{8}\b/gi, lang === "hi-IN" ? "आपका ऑर्डर" : "your order")
    .replace(/\bconfirmation[_\s-]*id\s*[:#]?\s*\S+/gi, "")
    .replace(/\b[DR]\d{3,5}\b/g, "")
    // Best-effort redaction of street-address fragments and 6-digit Indian PIN codes.
    .replace(/\b(?:flat|house|plot|apt|apartment|block|sector|street|st\.|road|rd\.|lane|marg|nagar)\s*(?:no\.?\s*)?[A-Za-z0-9/#-]{1,20}(?:,\s*[A-Za-z0-9\s-]{1,24}){0,2}/gi, "")
    .replace(/\b\d{6}\b/g, "")
    .replace(/₹\s*/g, "")
    .replace(/[{}[\]`*_~<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return genericFallback;
  return cleaned.slice(0, 260);
}

function isValidEta(eta: number | null | undefined): eta is number {
  return typeof eta === "number" && Number.isFinite(eta) && eta > 0 && eta <= 300;
}

const STATUS_LABELS_EN: Record<string, string> = {
  PLACED: "placed",
  ACCEPTED: "accepted by the restaurant",
  PREPARING: "being prepared",
  OUT_FOR_DELIVERY: "out for delivery",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

const STATUS_LABELS_HI: Record<string, string> = {
  PLACED: "प्लेस हो गया है",
  ACCEPTED: "रेस्टोरेंट ने स्वीकार कर लिया है",
  PREPARING: "तैयार हो रहा है",
  OUT_FOR_DELIVERY: "डिलीवरी के लिए निकल चुका है",
  DELIVERED: "डिलीवर हो गया है",
  CANCELLED: "रद्द कर दिया गया है",
};

/**
 * Builds concise, natural spoken text exclusively from finalized, trusted
 * structured assistant payloads in `en-IN` or `hi-IN`.
 * Never hardcodes ETA fallbacks, never reads addresses, IDs, tokens, or raw
 * tool/exception payloads aloud.
 */
export function buildSpokenSummary(
  content: string,
  structured?: StructuredAssistantPayload | null,
  language: SpeechLang = "en-IN",
): string {
  const isHi = language === "hi-IN";

  if (!structured) {
    return sanitizeSpokenText(content, language);
  }

  switch (structured.type) {
    case "recommendations": {
      if (structured.items.length === 0) {
        return isHi
          ? "आपकी शर्तों के अनुसार अभी कोई उपयुक्त डिश नहीं मिली। क्या मैं कोई दूसरा विकल्प देखूँ?"
          : "No eligible dishes matched your restrictions right now. Would you like me to check another option?";
      }
      const count = structured.items.length;
      const top = structured.items.slice(0, 3).map((it) => {
        const name = sanitizeSpokenText(it.dish_name, language);
        const etaPart = isValidEta(it.eta_minutes)
          ? isHi
            ? `, लगभग ${Math.round(it.eta_minutes)} मिनट में`
            : `, arriving in approximately ${Math.round(it.eta_minutes)} minutes`
          : "";
        return isHi
          ? `${name} ${it.price_inr} रुपये${etaPart}`
          : `${name} for ${it.price_inr} rupees${etaPart}`;
      });
      return isHi
        ? `मुझे ${count} सुरक्षित विकल्प मिले हैं। ${top.join(". ")}. क्या आप इनमें से कोई कार्ट में जोड़ना चाहेंगे?`
        : `I found ${count} ${count === 1 ? "option" : "options"}. ${top.join(". ")}. Would you like to add one to your cart?`;
    }

    case "cart_summary": {
      if (structured.item_count === 0) {
        return isHi
          ? "आपका कार्ट अभी खाली है।"
          : "Your cart is currently empty.";
      }
      const etaPart = isValidEta(structured.estimated_eta_minutes)
        ? isHi
          ? ` अनुमानित डिलीवरी लगभग ${Math.round(structured.estimated_eta_minutes)} मिनट।`
          : ` Estimated delivery is about ${Math.round(structured.estimated_eta_minutes)} minutes.`
        : "";
      return isHi
        ? `आपके कार्ट में ${structured.item_count} आइटम हैं, कुल ${structured.total_inr} रुपये।${etaPart}`
        : `Your cart has ${structured.item_count} ${structured.item_count === 1 ? "item" : "items"}, totaling ${structured.total_inr} rupees.${etaPart}`;
    }

    case "order_preview": {
      const restName = structured.restaurant_name
        ? sanitizeSpokenText(structured.restaurant_name, language)
        : "";
      const etaPart = isValidEta(structured.estimated_eta_minutes)
        ? isHi
          ? `, अनुमानित डिलीवरी लगभग ${Math.round(structured.estimated_eta_minutes)} मिनट`
          : `, estimated delivery around ${Math.round(structured.estimated_eta_minutes)} minutes`
        : isHi
          ? ", अनुमानित डिलीवरी समय अभी उपलब्ध नहीं है"
          : ", delivery estimate is unavailable right now";
      const hvNote = structured.requires_high_value_confirmation
        ? isHi
          ? " यह ऑर्डर 2000 रुपये से ऊपर है, इसलिए एक अतिरिक्त पुष्टि जरूरी होगी।"
          : " Because this order is above 2000 rupees, one extra confirmation step will be required."
        : "";
      if (isHi) {
        const fromPart = restName ? ` ${restName} से` : "";
        return `ऑर्डर प्रीव्यू${fromPart}। कुल राशि ${structured.total_inr} रुपये${etaPart}।${hvNote} कृपया देखकर पुष्टि करें।`;
      }
      const fromPart = restName ? ` from ${restName}` : "";
      return `Order preview${fromPart}. Total is ${structured.total_inr} rupees${etaPart}.${hvNote} Please review and confirm when you are ready.`;
    }

    case "approval_required": {
      if (structured.action_type === "CANCEL_ORDER") {
        const rest = structured.restaurant_name
          ? sanitizeSpokenText(structured.restaurant_name, language)
          : "";
        const items = structured.item_summary
          ? sanitizeSpokenText(structured.item_summary, language)
          : "";
        const total =
          typeof structured.total_inr === "number" ? structured.total_inr : null;
        if (isHi) {
          const what = items && rest ? `${rest} से ${items}` : rest || items || "यह ऑर्डर";
          const amt = total !== null ? ` (${total} रुपये)` : "";
          return `क्या आप ${what}${amt} को रद्द करना चाहते हैं? कृपया स्पष्ट रूप से बोलें: हाँ, मेरा ऑर्डर कैंसिल कर दो — या मेरा ऑर्डर रखो।`;
        }
        const what = items && rest ? `${items} from ${rest}` : rest || items || "this order";
        const amt = total !== null ? ` for ${total} rupees` : "";
        return `Would you like to cancel ${what}${amt}? Say Confirm cancellation, or Keep my order.`;
      }
      if (structured.action_type === "HIGH_VALUE_CONFIRMATION") {
        const total =
          typeof structured.total_inr === "number" ? structured.total_inr : null;
        if (isHi) {
          return total !== null
            ? `अंतिम पुष्टि जरूरी है। आपका ऑर्डर कुल ${total} रुपये का है। अभी ऑर्डर प्लेस नहीं हुआ है। आगे बढ़ने के लिए पुष्टि करें या रद्द करें।`
            : "अंतिम पुष्टि जरूरी है। अभी ऑर्डर प्लेस नहीं हुआ है। आगे बढ़ने के लिए पुष्टि करें या रद्द करें।";
        }
        return total !== null
          ? `Final confirmation needed. Your high-value order totals ${total} rupees. No order has been placed yet. Please confirm explicitly to proceed, or decline to cancel.`
          : "Final confirmation needed for this high-value order. No order has been placed yet. Please confirm explicitly to proceed, or decline to cancel.";
      }
      if (structured.action_type === "BUDGET_OVERRIDE") {
        const proposed =
          typeof structured.proposed_total_inr === "number"
            ? structured.proposed_total_inr
            : null;
        if (isHi) {
          return proposed !== null
            ? `यह बदलाव आपके सक्रिय बजट से ऊपर है और कुल ${proposed} रुपये का होगा। आपका स्थायी बजट नहीं बदलेगा। कृपया अनुमति दें या मौजूदा कार्ट रखें।`
            : "यह बदलाव आपके सक्रिय बजट से ऊपर है। आपका स्थायी बजट नहीं बदलेगा। कृपया अनुमति दें या मौजूदा कार्ट रखें।";
        }
        return proposed !== null
          ? `This change exceeds your active budget and would total ${proposed} rupees. Your permanent budget will not change. Please approve or keep your current cart.`
          : "This change exceeds your active budget. Your permanent budget will not change. Please approve or keep your current cart.";
      }
      if (structured.action_type === "RESTAURANT_SWITCH") {
        const cur = structured.current_restaurant_name
          ? sanitizeSpokenText(structured.current_restaurant_name, language)
          : isHi
            ? "दूसरे रेस्टोरेंट"
            : "another restaurant";
        const next = structured.proposed_restaurant_name
          ? sanitizeSpokenText(structured.proposed_restaurant_name, language)
          : isHi
            ? "नए रेस्टोरेंट"
            : "the new restaurant";
        return isHi
          ? `आपके कार्ट में अभी ${cur} के आइटम हैं। क्या आप ${next} पर स्विच करना चाहते हैं?`
          : `Your cart currently has items from ${cur}. Please confirm if you want to switch to ${next}.`;
      }
      return isHi
        ? "यह बदलाव करने से पहले आपकी स्पष्ट अनुमति जरूरी है।"
        : "Your explicit approval is required before making this change.";
    }

    case "order_confirmation": {
      const statusUpper = structured.status.toUpperCase();
      if (statusUpper === "CANCELLED") {
        return isHi
          ? `आपका ${structured.total_inr} रुपये का ऑर्डर रद्द कर दिया गया है।`
          : `Your order for ${structured.total_inr} rupees has been cancelled.`;
      }
      const etaPart = isValidEta(structured.estimated_eta_minutes)
        ? isHi
          ? `, अनुमानित डिलीवरी लगभग ${Math.round(structured.estimated_eta_minutes)} मिनट।`
          : `, estimated delivery in approximately ${Math.round(structured.estimated_eta_minutes)} minutes.`
        : isHi
          ? "। अनुमानित डिलीवरी समय अभी उपलब्ध नहीं है।"
          : ". Delivery time estimate is currently unavailable.";
      return isHi
        ? `आपका ऑर्डर ${structured.total_inr} रुपये में प्लेस हो गया है${etaPart}`
        : `Your order is placed for ${structured.total_inr} rupees${etaPart}`;
    }

    case "order_tracking": {
      const statusUpper = structured.status.toUpperCase();
      if (statusUpper === "CANCELLED") {
        const rest = structured.restaurant_name
          ? sanitizeSpokenText(structured.restaurant_name, language)
          : "";
        const total =
          typeof structured.total_inr === "number" ? structured.total_inr : null;
        if (isHi) {
          const fromPart = rest ? ` ${rest} से` : "";
          const amtPart = total !== null ? ` ${total} रुपये का` : "";
          return `आपका${fromPart}${amtPart} ऑर्डर रद्द कर दिया गया है। एक सिम्युलेटेड पूरा रिफंड शुरू हो गया है।`;
        }
        const fromPart = rest ? ` from ${rest}` : "";
        const amtPart = total !== null ? ` for ${total} rupees` : "";
        return `Your order${fromPart}${amtPart} has been cancelled. A simulated full refund has been initiated.`;
      }
      const label = isHi
        ? (STATUS_LABELS_HI[statusUpper] ?? "प्रक्रिया में है")
        : (STATUS_LABELS_EN[statusUpper] ?? "in progress");
      const etaPart =
        statusUpper !== "DELIVERED" && isValidEta(structured.estimated_eta_minutes)
          ? isHi
            ? ` अनुमानित डिलीवरी लगभग ${Math.round(structured.estimated_eta_minutes)} मिनट।`
            : ` Estimated delivery in about ${Math.round(structured.estimated_eta_minutes)} minutes.`
          : "";
      return isHi
        ? `आपके ऑर्डर की स्थिति: ${label}।${etaPart}`
        : `Your order status is ${label}.${etaPart}`;
    }

    case "clarification": {
      const safe = sanitizeSpokenText(structured.question, language);
      return (
        safe ||
        (isHi
          ? "कृपया बताएं कि आप क्या ऑर्डर करना चाहेंगे।"
          : "Could you clarify what you would like to order?")
      );
    }

    case "error": {
      const safe = sanitizeSpokenText(structured.message, language);
      return (
        safe ||
        (isHi
          ? "यह अनुरोध अभी पूरा नहीं हो सका। कृपया स्क्रीन पर देखें।"
          : "That request could not be completed right now. Please check the screen.")
      );
    }

    case "text":
    default: {
      // Detect simple cancelled confirmation phrasing in text responses.
      const lower = content.toLowerCase();
      if (/\bcancelled\b|\bradd\b|कैंसिल|रद्द/.test(lower)) {
        return sanitizeSpokenText(content, language);
      }
      return sanitizeSpokenText(content, language);
    }
  }
}
