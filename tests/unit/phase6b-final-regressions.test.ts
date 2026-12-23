import { describe, expect, it } from "vitest";
import { detectConflictingFoodRequest } from "@/lib/agent/conflicting-request";
import {
  extractExplicitAllergensFromText,
  extractExplicitBudgetFromText,
  extractExplicitEtaFromText,
  isUserMessageHinglish,
  reconcileMaxPriceWithUserText,
} from "@/lib/agent/llm/constraint-normalizer";

describe("Phase 6B — Budget reconciliation ignores unsupported LLM proposals", () => {
  const manualPrompt =
    "Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes. I'm allergic to peanuts.";

  it.each([300, 299, 30, 29, 28, 3, 500])(
    "always preserves grounded maxPriceInclusive=299 when LLM proposes %i (lt & lte)",
    (amount) => {
      for (const operator of ["lt", "lte"] as const) {
        const res = reconcileMaxPriceWithUserText({
          userMessage: manualPrompt,
          llmBudget: { amount, operator },
        });
        expect(res?.maxPriceInclusive).toBe(299);
        expect(res?.amountInr).toBe(300);
        expect(res?.operator).toBe("lt");
      }
    },
  );

  it("handles English, Hinglish, Hindi, reversed order, and multiple durations", () => {
    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "Bhai, kuch spicy vegetarian dikhao, 300 ke andar, peanuts bilkul nahi.",
        llmBudget: { amount: 29, operator: "lt" },
      })?.maxPriceInclusive,
    ).toBe(299);

    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "300 रुपये के अंदर, 30 मिनट में",
        llmBudget: { amount: 28, operator: "lt" },
      })?.maxPriceInclusive,
    ).toBe(299);

    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "within 30 minutes or 45 minutes, under 300 rupees",
        llmBudget: { amount: 28, operator: "lte" },
      })?.maxPriceInclusive,
    ).toBe(299);

    expect(
      reconcileMaxPriceWithUserText({
        userMessage: "within 30 minutes or 45 minutes",
        llmBudget: { amount: 29, operator: "lt" },
      }),
    ).toBeNull();

    // Multiple genuine monetary constraints keep the stricter grounded value.
    expect(
      extractExplicitBudgetFromText("under 400 rupees, budget of 300 rupees")
        ?.maxPriceInclusive,
    ).toBe(300);

    expect(
      extractExplicitEtaFromText("arriving within 25 minutes or 30 minutes"),
    ).toBe(25);
  });
});

describe("Phase 6B — Multi-allergen suffix & prefix negation extraction", () => {
  it("extracts all allergens across shared English, Hinglish, and Hindi lists", () => {
    const sort = (arr: string[]) => [...arr].sort();

    expect(sort(extractExplicitAllergensFromText("Peanuts, dairy bilkul nahi."))).toEqual([
      "dairy",
      "peanut",
    ]);
    expect(sort(extractExplicitAllergensFromText("Peanuts aur dairy bilkul nahi."))).toEqual([
      "dairy",
      "peanut",
    ]);
    expect(
      sort(extractExplicitAllergensFromText("Peanuts, dairy aur soy nahi chahiye.")),
    ).toEqual(["dairy", "peanut", "soy"]);
    expect(sort(extractExplicitAllergensFromText("Peanut, dairy and soy allergy."))).toEqual([
      "dairy",
      "peanut",
      "soy",
    ]);
    expect(sort(extractExplicitAllergensFromText("No peanuts, dairy or gluten."))).toEqual([
      "dairy",
      "gluten",
      "peanut",
    ]);
    expect(
      sort(extractExplicitAllergensFromText("I am allergic to peanuts and dairy.")),
    ).toEqual(["dairy", "peanut"]);
    expect(sort(extractExplicitAllergensFromText("मूंगफली, दूध से एलर्जी है।"))).toEqual([
      "dairy",
      "peanut",
    ]);
    expect(
      sort(extractExplicitAllergensFromText("मुझे मूंगफली और दूध से एलर्जी है।")),
    ).toEqual(["dairy", "peanut"]);
    expect(
      sort(extractExplicitAllergensFromText("मूंगफली, दूध और सोया बिल्कुल नहीं।")),
    ).toEqual(["dairy", "peanut", "soy"]);
    expect(sort(extractExplicitAllergensFromText("Peanut-free and dairy-free."))).toEqual([
      "dairy",
      "peanut",
    ]);
  });

  it("protects mixed positive food requests from false allergen exclusions", () => {
    expect(extractExplicitAllergensFromText("I want paneer, but no peanuts.")).toEqual([
      "peanut",
    ]);
    expect(extractExplicitAllergensFromText("Chicken curry please, no dairy.")).toEqual([
      "dairy",
    ]);
    expect(
      extractExplicitAllergensFromText("I want milk, but I am allergic to peanuts."),
    ).toEqual(["peanut"]);
  });
});

describe("Phase 6B — Grammar & language consistency polish", () => {
  it("uses correct indefinite article ('an egg allergy', 'a peanut allergy')", () => {
    const egg = detectConflictingFoodRequest({
      userMessage: "egg fried rice please",
      effectiveDiet: "nonveg",
      excludedAllergens: ["egg"],
    });
    expect(egg?.explanationPrefix).toContain("an egg allergy");
    expect(egg?.explanationPrefix).not.toContain("a egg allergy");
    expect(egg?.explanationPrefix.toLowerCase()).not.toContain("guaranteed");

    const peanut = detectConflictingFoodRequest({
      userMessage: "peanut curry please",
      effectiveDiet: "veg",
      excludedAllergens: ["peanut"],
    });
    expect(peanut?.explanationPrefix).toContain("a peanut allergy");
  });

  it("distinguishes plain English from Hinglish and Hindi Devanagari", () => {
    expect(isUserMessageHinglish("egg fried rice please")).toBe(false);
    expect(
      isUserMessageHinglish(
        "Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes.",
      ),
    ).toBe(false);
    expect(
      isUserMessageHinglish("Bhai, kuch spicy vegetarian dikhao, 300 ke andar."),
    ).toBe(true);
    expect(isUserMessageHinglish("Pehla wala add karo.")).toBe(true);
    expect(isUserMessageHinglish("तीखा वेज खाना 300 रुपये के अंदर")).toBe(true);
  });
});
