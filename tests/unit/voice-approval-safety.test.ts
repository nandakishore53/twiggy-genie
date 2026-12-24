import { describe, expect, it } from "vitest";
import { classifyConsentForAction } from "@/lib/agent/consent";
import { chatRequestSchema } from "@/lib/validation/agent";

describe("hands-free voice approval safety", () => {
  it("rejects bare ambiguous affirmations in hands-free voice mode", () => {
    const barePhrases = [
      "yes",
      "yeah",
      "yep",
      "ok proceed",
      "confirm",
      "confirmed",
      "go ahead",
      "proceed",
      "approve",
      "haan",
      "haan ji",
      "ha",
      "theek hai",
      "kar do",
      "हाँ",
      "ठीक है",
      "कर दो",
    ];
    for (const phrase of barePhrases) {
      expect(
        classifyConsentForAction(phrase, "ORDER_CONFIRMATION", {
          inputMode: "voice_hands_free",
        }),
        `Expected '${phrase}' to be UNKNOWN for ORDER_CONFIRMATION in voice_hands_free`,
      ).toBe("UNKNOWN");
      expect(
        classifyConsentForAction(phrase, "HIGH_VALUE_CONFIRMATION", {
          inputMode: "voice_hands_free",
        }),
        `Expected '${phrase}' to be UNKNOWN for HIGH_VALUE_CONFIRMATION in voice_hands_free`,
      ).toBe("UNKNOWN");
      expect(
        classifyConsentForAction(phrase, "BUDGET_OVERRIDE", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("UNKNOWN");
      expect(
        classifyConsentForAction(phrase, "RESTAURANT_SWITCH", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("UNKNOWN");
    }
  });

  it("preserves existing bare 'yes' approval in text mode", () => {
    expect(
      classifyConsentForAction("yes", "ORDER_CONFIRMATION", {
        inputMode: "text",
      }),
    ).toBe("APPROVE");
    expect(classifyConsentForAction("haan", "BUDGET_OVERRIDE")).toBe("APPROVE");
  });

  it("accepts explicit English, Hinglish, and Hindi order phrases strictly for order scopes", () => {
    const orderPhrases = [
      "Confirm my order.",
      "Yes, place my order.",
      "Place the order",
      "Haan, order confirm kar do.",
      "ऑर्डर कन्फर्म कर दो।",
      "Yes, I confirm the high value order.",
    ];
    for (const phrase of orderPhrases) {
      expect(
        classifyConsentForAction(phrase, "ORDER_CONFIRMATION", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("APPROVE");
      expect(
        classifyConsentForAction(phrase, "HIGH_VALUE_CONFIRMATION", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("APPROVE");
      // Must NEVER authorize budget override or restaurant switch.
      expect(
        classifyConsentForAction(phrase, "BUDGET_OVERRIDE", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("UNKNOWN");
      expect(
        classifyConsentForAction(phrase, "RESTAURANT_SWITCH", {
          inputMode: "voice_hands_free",
        }),
      ).toBe("UNKNOWN");
    }
  });

  it("keeps budget approval strictly separate from order placement in voice mode", () => {
    expect(
      classifyConsentForAction(
        "Increase my budget for this order",
        "BUDGET_OVERRIDE",
        { inputMode: "voice_hands_free" },
      ),
    ).toBe("APPROVE");
    expect(
      classifyConsentForAction("Budget badha do", "BUDGET_OVERRIDE", {
        inputMode: "voice_hands_free",
      }),
    ).toBe("APPROVE");
    expect(
      classifyConsentForAction(
        "Increase my budget for this order",
        "ORDER_CONFIRMATION",
        { inputMode: "voice_hands_free" },
      ),
    ).toBe("UNKNOWN");
    expect(
      classifyConsentForAction("Budget badha do", "HIGH_VALUE_CONFIRMATION", {
        inputMode: "voice_hands_free",
      }),
    ).toBe("UNKNOWN");
  });

  it("handles declines, conditional modifications, and late allergy changes in voice mode", () => {
    expect(
      classifyConsentForAction(
        "No, cancel that order preview.",
        "ORDER_CONFIRMATION",
        { inputMode: "voice_hands_free" },
      ),
    ).toBe("DECLINE");
    expect(
      classifyConsentForAction("Nahi, order mat karo.", "ORDER_CONFIRMATION", {
        inputMode: "voice_hands_free",
      }),
    ).toBe("DECLINE");
    expect(
      classifyConsentForAction(
        "Yes, confirm my order but change the quantity.",
        "ORDER_CONFIRMATION",
        { inputMode: "voice_hands_free" },
      ),
    ).toBe("CONDITIONAL_OR_MODIFIED");
    expect(
      classifyConsentForAction(
        "Confirm my order, actually I am allergic to peanuts.",
        "ORDER_CONFIRMATION",
        { inputMode: "voice_hands_free" },
      ),
    ).toBe("SAFETY_RESTRICTION_CHANGE");
  });

  it("validates inputMode strictly on chatRequestSchema", () => {
    expect(
      chatRequestSchema.safeParse({
        conversationId: "conv_1",
        message: "Hi",
        inputMode: "voice_hands_free",
      }).success,
    ).toBe(true);
    expect(
      chatRequestSchema.safeParse({
        conversationId: "conv_1",
        message: "Hi",
        inputMode: "text",
      }).success,
    ).toBe(true);
    expect(
      chatRequestSchema.safeParse({
        conversationId: "conv_1",
        message: "Hi",
      }).success,
    ).toBe(true);
    expect(
      chatRequestSchema.safeParse({
        conversationId: "conv_1",
        message: "Hi",
        inputMode: "bypass_voice",
      }).success,
    ).toBe(false);
  });
});
