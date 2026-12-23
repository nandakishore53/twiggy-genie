import { describe, expect, it } from "vitest";
import {
  extractDurationNumbersFromText,
  extractExplicitBudgetFromText,
  extractExplicitEtaFromText,
  isAllergenGroundedInText,
  reconcileMaxPriceWithUserText,
  sanitizeFreeTextSearchQuery,
} from "@/lib/agent/llm/constraint-normalizer";
import { resolveRecommendationOrdinal } from "@/lib/agent/memory";
import { extractRequestedDishPhrase } from "@/lib/commerce/recommendation-relevance";

describe("Manual user bug regression — price vs delivery time parsing", () => {
  it("parses all Step 3 expressions without confusing minutes for rupees", () => {
    // 1. "under 300 rupees within 30 minutes"
    expect(extractExplicitBudgetFromText("under 300 rupees within 30 minutes")?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText("under 300 rupees within 30 minutes")).toBe(30);

    // 2. "within 30 minutes" -> ETA=30, NO monetary budget!
    expect(extractExplicitBudgetFromText("within 30 minutes")).toBeNull();
    expect(extractExplicitEtaFromText("within 30 minutes")).toBe(30);

    // 3. "within 300 rupees" -> max_price=300
    expect(extractExplicitBudgetFromText("within 300 rupees")?.maxPriceInclusive).toBe(300);
    expect(extractExplicitEtaFromText("within 300 rupees")).toBeNull();

    // 4. "under 30 minutes" -> ETA=30, NO monetary budget!
    expect(extractExplicitBudgetFromText("under 30 minutes")).toBeNull();
    expect(extractExplicitEtaFromText("under 30 minutes")).toBe(30);

    // 5. "under ₹300 arriving in 25 minutes"
    expect(extractExplicitBudgetFromText("under ₹300 arriving in 25 minutes")?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText("under ₹300 arriving in 25 minutes")).toBe(25);

    // 6. "300 ke andar, 30 minute mein"
    expect(extractExplicitBudgetFromText("300 ke andar, 30 minute mein")?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText("300 ke andar, 30 minute mein")).toBe(30);

    // 7. "30 minutes ke andar" -> ETA=30, NO monetary budget!
    expect(extractExplicitBudgetFromText("30 minutes ke andar")).toBeNull();
    expect(extractExplicitEtaFromText("30 minutes ke andar")).toBe(30);

    // 8. "300 रुपये के अंदर, 30 मिनट में"
    expect(extractExplicitBudgetFromText("300 रुपये के अंदर, 30 मिनट में")?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText("300 रुपये के अंदर, 30 मिनट में")).toBe(30);

    // 9. "food for two under 500"
    expect(extractExplicitBudgetFromText("food for two under 500")?.maxPriceInclusive).toBe(499);

    // 10. Order reversed: "within 30 minutes under 300 rupees" still skips 30 min and catches 300!
    expect(extractExplicitBudgetFromText("within 30 minutes under 300 rupees")?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText("within 30 minutes under 300 rupees")).toBe(30);

    // 11. Exact reported user prompt
    const reported =
      "Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes. I'm allergic to peanuts.";
    expect(extractExplicitBudgetFromText(reported)?.maxPriceInclusive).toBe(299);
    expect(extractExplicitEtaFromText(reported)).toBe(30);
    expect(extractDurationNumbersFromText(reported).has(30)).toBe(true);
  });

  it("never lets non-monetary counts, distances, ratings, or spice levels become rupees", () => {
    expect(extractExplicitBudgetFromText("within 5 km")).toBeNull();
    expect(extractExplicitBudgetFromText("up to 4 stars")).toBeNull();
    expect(extractExplicitBudgetFromText("at most 3 people")).toBeNull();
    expect(extractExplicitBudgetFromText("max 2 plates")).toBeNull();
    expect(extractExplicitBudgetFromText("under 4 spice level")).toBeNull();
  });

  it("rejects LLM-proposed budgets that echo a delivery duration number", () => {
    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "within 30 minutes please",
        llmBudget: { amount: 30, operator: "lte" },
      }),
    ).toBeNull();

    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "under 30 minutes please",
        llmBudget: { amount: 29, operator: "lt" },
      }),
    ).toBeNull();

    // When both a real budget and duration exist, real budget wins even if LLM returned 30!
    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "under 300 rupees within 30 minutes",
        llmBudget: { amount: 30, operator: "lte" },
      })?.maxPriceInclusive,
    ).toBe(299);
  });
});

describe("Manual user bug regression — query leakage & allergen grounding", () => {
  it("strips descriptive, Hinglish, currency, time, and allergen words while keeping real names", () => {
    expect(sanitizeFreeTextSearchQuery("spicy vegetarian")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("Bhai kuch spicy vegetarian dikhao")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("peanuts allergic")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("under 300 rupees within 30 minutes")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("arriving within 30 minutes")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("Masala Dosa")).toBe("Masala Dosa");
    expect(sanitizeFreeTextSearchQuery("Spice House 7")).toBe("Spice House 7");
  });

  it("does not turn broad exploratory prompts into a named dish search", () => {
    expect(
      extractRequestedDishPhrase({
        userMessage:
          "Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes. I'm allergic to peanuts.",
      }),
    ).toBeUndefined();
    expect(
      extractRequestedDishPhrase({
        userMessage: "Bhai, kuch spicy vegetarian dikhao, 300 ke andar, peanuts bilkul nahi.",
      }),
    ).toBeUndefined();
  });

  it("rejects ungrounded LLM allergen hallucinations while keeping mentioned allergens", () => {
    const prompt =
      "Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes. I'm allergic to peanuts.";
    expect(isAllergenGroundedInText("peanut", prompt)).toBe(true);
    expect(isAllergenGroundedInText("egg", prompt)).toBe(false);
    expect(isAllergenGroundedInText("gluten", prompt)).toBe(false);
    expect(isAllergenGroundedInText("dairy", prompt)).toBe(false);
    expect(isAllergenGroundedInText("shellfish", prompt)).toBe(false);
    expect(isAllergenGroundedInText("soy", prompt)).toBe(false);
    expect(isAllergenGroundedInText("tree_nut", prompt)).toBe(false);
  });
});

describe("Manual user bug regression — Hinglish ordinal resolution", () => {
  it("resolves Pehla / Dusra / Teesra against stored recommendations", () => {
    const memory = {
      lastRecommendations: [
        {
          index: 1,
          dishId: "D1",
          dishName: "Dish One",
          restaurantId: "R1",
          restaurantName: "Rest One",
          priceInr: 200,
          etaMinutes: 20,
          spiceLevel: 3,
        },
        {
          index: 2,
          dishId: "D2",
          dishName: "Dish Two",
          restaurantId: "R2",
          restaurantName: "Rest Two",
          priceInr: 250,
          etaMinutes: 25,
          spiceLevel: 4,
        },
      ],
    };
    expect(resolveRecommendationOrdinal("Pehla wala add karo.", memory)?.dishId).toBe("D1");
    expect(resolveRecommendationOrdinal("dusra wala add karo", memory)?.dishId).toBe("D2");
    expect(resolveRecommendationOrdinal("Pehla wala add karo.", {})).toBeNull();
  });
});
