import { describe, expect, it, vi } from "vitest";

const findManyMock = vi.fn();
vi.mock("@/lib/db/client", () => ({
  getDb: () => ({ dish: { findMany: findManyMock } }),
}));

import { explainZeroSearchResults } from "@/lib/commerce/search-explain";

describe("Accurate evidence-grounded allergen explanations (#17, #24, #31, #38)", () => {
  it("never generalizes 'Chinese contains soy' for a cuisine search with 0 eligible dishes", async () => {
    findManyMock.mockResolvedValueOnce([
      {
        name: "Hakka Noodles",
        vegType: "veg",
        jainFriendly: false,
        allergens: ["soy", "gluten"],
        priceInr: 240,
        prepMinutes: 15,
        spiceLevel: 3,
        restaurant: { isOpen: true, lat: 18.52, lng: 73.85 },
      },
    ]);

    const res = await explainZeroSearchResults({
      city: "Pune",
      userLat: 18.52,
      userLng: 73.85,
      query: "chinese",
      effectiveDiet: "veg",
      excludedAllergens: ["soy"],
    });

    expect(res.reason).toBe("allergen_conflict");
    expect(res.humanMessage).not.toMatch(/chinese (?:dishes )?contains?/i);
    expect(res.humanMessage).toContain("couldn't find any eligible Chinese dishes in Pune");
    expect(res.humanMessage).toContain("soy restriction");
    expect(res.humanMessage).not.toMatch(/guarantee|safe from cross/i);
  });

  it("references menu data accurately when an EXACT dish lists the excluded allergen", async () => {
    findManyMock.mockResolvedValueOnce([
      {
        name: "Prawn Curry",
        vegType: "nonveg",
        jainFriendly: false,
        allergens: ["shellfish"],
        priceInr: 320,
        prepMinutes: 20,
        spiceLevel: 4,
        restaurant: { isOpen: true, lat: 13.08, lng: 80.27 },
      },
    ]);

    const res = await explainZeroSearchResults({
      city: "Chennai",
      userLat: 13.08,
      userLng: 80.27,
      query: "prawn curry",
      effectiveDiet: "nonveg",
      excludedAllergens: ["shellfish"],
    });

    expect(res.reason).toBe("allergen_conflict");
    expect(res.humanMessage).toContain("Prawn curry lists shellfish as an allergen in the menu data");
    expect(res.suggestedFallbackQuery).toBe("curry");
  });

  it("clearly reports city unavailability when no catalogue dishes match at all", async () => {
    findManyMock.mockResolvedValueOnce([]);
    const res = await explainZeroSearchResults({
      city: "Hyderabad",
      userLat: 17.38,
      userLng: 78.48,
      cuisine: "Chinese",
      effectiveDiet: "veg",
      excludedAllergens: ["soy"],
    });

    expect(res.reason).toBe("not_found");
    expect(res.humanMessage).toBe(
      "No Chinese dishes were found in Hyderabad. Would you like to explore another cuisine?",
    );
  });
});
