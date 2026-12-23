import { describe, expect, it } from "vitest";
import {
  extractRequestedDishPhrase,
  extractRequestedPartyQuantity,
  rankAndFilterRelevantRecommendations,
  scoreDishRelevance,
} from "@/lib/commerce/recommendation-relevance";

describe("Recommendation relevance (regression for official intents #15 and #19)", () => {
  it("never ranks Pav Bhaji from 'Biryani Express 93' as a chicken biryani substitute (#15)", () => {
    const req = extractRequestedDishPhrase({
      userMessage: "chicken biryani for two",
      sanitizedQuery: "chicken biryani",
    });
    expect(req).toBe("chicken biryani");
    expect(extractRequestedPartyQuantity("chicken biryani for two")).toBe(2);

    const candidates = [
      { dishId: "D1", dishName: "Pav Bhaji (Regular)", priceInr: 92, etaMinutes: 34 },
      { dishId: "D2", dishName: "Mutton Biryani (Regular)", priceInr: 280, etaMinutes: 25 },
      { dishId: "D3", dishName: "Chicken Biryani (Special)", priceInr: 260, etaMinutes: 28 },
    ];
    const ranked = rankAndFilterRelevantRecommendations(req, candidates, 40);
    expect(ranked.items.map((x) => x.dishId)).toEqual(["D3", "D2"]);
    expect(ranked.droppedCount).toBe(1);
    expect(scoreDishRelevance("chicken biryani", "Pav Bhaji (Regular)").score).toBe(0);
  });

  it("excludes Peanut Chikki, Bhel Puri, and Kadai Paneer when user asked for egg fried rice (#19)", () => {
    const req = extractRequestedDishPhrase({
      userMessage: "egg fried rice please",
    });
    expect(req).toBe("egg fried rice");

    const candidates = [
      { dishId: "D1", dishName: "Rava Upma", priceInr: 272, etaMinutes: 21 },
      { dishId: "D2", dishName: "Peanut Chikki (Special)", priceInr: 124, etaMinutes: 41 },
      { dishId: "D3", dishName: "Lemon Rice (Combo)", priceInr: 228, etaMinutes: 47 },
      { dishId: "D4", dishName: "Kadai Paneer (Regular)", priceInr: 272, etaMinutes: 32 },
      { dishId: "D5", dishName: "Bhel Puri", priceInr: 92, etaMinutes: 26 },
      { dishId: "D6", dishName: "Veg Fried Rice", priceInr: 190, etaMinutes: 22 },
    ];
    const ranked = rankAndFilterRelevantRecommendations(req, candidates, 40);
    expect(ranked.items.map((x) => x.dishId)).toEqual(["D6", "D3"]);
    expect(ranked.items.some((x) => x.dishName.includes("Peanut Chikki"))).toBe(false);
    expect(ranked.items.some((x) => x.dishName.includes("Bhel Puri"))).toBe(false);
    expect(ranked.items.some((x) => x.dishName.includes("Kadai Paneer"))).toBe(false);
  });

  it("returns empty array cleanly when no sufficiently relevant alternative exists", () => {
    const candidates = [
      { dishId: "D1", dishName: "Gulab Jamun", priceInr: 120, etaMinutes: 20 },
      { dishId: "D2", dishName: "Pav Bhaji", priceInr: 100, etaMinutes: 25 },
    ];
    const ranked = rankAndFilterRelevantRecommendations("chicken biryani", candidates, 40);
    expect(ranked.items).toEqual([]);
    expect(ranked.droppedCount).toBe(2);
  });

  it("preserves exact, variant, and family priority order deterministically", () => {
    expect(scoreDishRelevance("masala dosa", "Masala Dosa (Regular)").tier).toBe("exact");
    expect(scoreDishRelevance("masala dosa", "Mysore Masala Dosa").tier).toBe("variant");
    expect(scoreDishRelevance("masala dosa", "Plain Dosa").tier).toBe("same_family");
    expect(scoreDishRelevance("masala dosa", "Chole Bhature").tier).toBe("unrelated");
  });

  it("passes through general browsing queries unmodified", () => {
    const candidates = [
      { dishId: "D1", dishName: "Masala Dosa", priceInr: 200, etaMinutes: 20 },
      { dishId: "D2", dishName: "Pani Puri", priceInr: 90, etaMinutes: 15 },
    ];
    const ranked = rankAndFilterRelevantRecommendations(undefined, candidates, 40);
    expect(ranked.items).toHaveLength(2);
    expect(ranked.droppedCount).toBe(0);
  });

  it("treats broad category/cuisine words like 'dessert' and 'chinese' as non-literal filters (#13, #27)", () => {
    expect(extractRequestedDishPhrase({ userMessage: "a dessert under 150", sanitizedQuery: "dessert" })).toBeUndefined();
    expect(extractRequestedDishPhrase({ userMessage: "chinese food, I am allergic to soy", sanitizedQuery: "chinese" })).toBeUndefined();
  });
});
