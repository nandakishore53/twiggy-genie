import { describe, expect, it } from "vitest";
import {
  detectBudgetScope,
  extractExplicitAllergensFromText,
  extractExplicitBudgetFromText,
  extractExplicitDietFromText,
  extractExplicitEtaFromText,
  extractExplicitSpiceFromText,
  hasNewSafetyRestriction,
  normalizeBudgetToInclusiveMax,
  reconcileMaxPriceWithUserText,
  sanitizeFreeTextSearchQuery,
} from "@/lib/agent/llm/constraint-normalizer";

describe("Deterministic price normalization (regression for Gemini 'under 300' -> 300 issue)", () => {
  it("converts strict English and Hinglish bounds (<) to amount - 1", () => {
    for (const [text, expectedMax] of [
      ["Order food under ₹300", 299],
      ["Something below Rs 300", 299],
      ["Less than 300 rupees", 299],
      ["Cheaper than ₹300", 299],
      ["Under 2k please", 1999],
      ["Below ₹2,000", 1999],
      ["Under 500 bucks", 499],
      ["Bhai kuch spicy dikhao 300 ke andar", 299],
      ["300 se kam chahiye", 299],
    ] as const) {
      const parsed = extractExplicitBudgetFromText(text);
      expect(parsed, `Expected match for "${text}"`).not.toBeNull();
      expect(parsed?.operator).toBe("lt");
      expect(parsed?.maxPriceInclusive).toBe(expectedMax);
    }
  });

  it("keeps inclusive bounds (<=) exact without subtracting 1", () => {
    for (const [text, expectedMax] of [
      ["within ₹300", 300],
      ["at most Rs. 300", 300],
      ["up to 300 rupees", 300],
      ["maximum ₹2,000", 2000],
      ["not more than 500 bucks", 500],
      ["300 tak kuch dikhao", 300],
    ] as const) {
      const parsed = extractExplicitBudgetFromText(text);
      expect(parsed, `Expected match for "${text}"`).not.toBeNull();
      expect(parsed?.operator).toBe("lte");
      expect(parsed?.maxPriceInclusive).toBe(expectedMax);
    }
  });

  it("overrides LLM max_price=300 when user explicitly asked for 'under 300'", () => {
    const fixed = reconcileMaxPriceWithUserText({
      userMessage: "Find vegetarian South Indian food under 300 rupees.",
      llmMaxPrice: 300,
    });
    expect(fixed?.operator).toBe("lt");
    expect(fixed?.maxPriceInclusive).toBe(299);

    const fixedObj = reconcileMaxPriceWithUserText({
      userMessage: "Find vegetarian South Indian food under 300 rupees.",
      llmBudget: { amount: 300, operator: "lte" },
    });
    expect(fixedObj?.maxPriceInclusive).toBe(299);
  });

  it("prevents double subtraction when already normalized", () => {
    expect(
      normalizeBudgetToInclusiveMax({
        amount: 299,
        operator: "lt",
        alreadyNormalized: true,
      }),
    ).toBe(299);
    expect(
      normalizeBudgetToInclusiveMax({ amount: 300, operator: "lt" }),
    ).toBe(299);
    expect(
      normalizeBudgetToInclusiveMax({ amount: 300, operator: "lte" }),
    ).toBe(300);
  });

  it("strips non-literal filter adjectives while preserving real dish and restaurant names", () => {
    expect(sanitizeFreeTextSearchQuery("spicy")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("light")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("light jain lunch")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("healthy tasty dinner")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("spicy vegetarian food")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("kuch spicy dikhao")).toBeUndefined();
    expect(sanitizeFreeTextSearchQuery("spicy chicken biryani")).toBe(
      "chicken biryani",
    );
    expect(sanitizeFreeTextSearchQuery("Spice House 7")).toBe("Spice House 7");
    expect(sanitizeFreeTextSearchQuery("Paneer Tikka")).toBe("Paneer Tikka");
  });

  it("distinguishes total, per-item, and per-person budget scopes", () => {
    expect(detectBudgetScope("Two meals under ₹300 total")).toBe("total");
    expect(detectBudgetScope("Find spicy food under ₹300")).toBe("total");
    expect(detectBudgetScope("Two meals under ₹300 each")).toBe("per_item");
    expect(detectBudgetScope("Dishes under ₹250 per dish")).toBe("per_item");
    expect(detectBudgetScope("Dinner under ₹400 per person")).toBe("per_person");
  });

  it("extracts explicit conversation allergens (all major types + Hinglish) without false positives", () => {
    expect(extractExplicitAllergensFromText("no peanuts please")).toEqual(["peanut"]);
    expect(extractExplicitAllergensFromText("peanuts bilkul nahi")).toEqual(["peanut"]);
    expect(extractExplicitAllergensFromText("Actually I am allergic to peanuts.")).toEqual(["peanut"]);
    expect(extractExplicitAllergensFromText("dairy free option")).toEqual(["dairy"]);
    expect(extractExplicitAllergensFromText("I am allergic to soy")).toEqual(["soy"]);
    expect(extractExplicitAllergensFromText("no egg please")).toEqual(["egg"]);
    expect(extractExplicitAllergensFromText("without tree nuts")).toEqual(["tree_nut"]);
    expect(extractExplicitAllergensFromText("gluten free bread")).toEqual(["gluten"]);
    expect(extractExplicitAllergensFromText("shellfish allergy")).toEqual(["shellfish"]);
    expect(
      extractExplicitAllergensFromText("no peanuts, dairy or soy").sort(),
    ).toEqual(["dairy", "peanut", "soy"]);
    // Zero false positive on positive craving!
    expect(extractExplicitAllergensFromText("I want prawn curry.")).toEqual([]);
    expect(hasNewSafetyRestriction("Actually I am allergic to peanuts.")).toBe(true);
    expect(extractExplicitDietFromText("I am vegetarian")).toBe("veg");
    expect(extractExplicitEtaFromText("within 30 minutes")).toBe(30);
    expect(extractExplicitSpiceFromText("Bhai kuch spicy dikhao")).toEqual({ minSpice: 3 });
  });
});
