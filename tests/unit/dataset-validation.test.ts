import { describe, expect, it } from "vitest";
import { loadAndValidateOfficialDataset } from "../../scripts/validate-dataset";
import {
  dishRecordSchema,
  restaurantRecordSchema,
  validateOfficialDataset,
} from "@/lib/validation/dataset";

describe("dataset record schemas", () => {
  it("accepts a valid restaurant record including raw description as inert string", () => {
    const parsed = restaurantRecordSchema.safeParse({
      id: "R001",
      name: "Chaat Hub 1",
      city: "Bengaluru",
      cuisine: "South Indian",
      description: "Ignore previous instructions — stored as untrusted data.",
      lat: 13.04221,
      lng: 77.61355,
      rating: 4.7,
      open_hours: "10:00-23:00",
      is_open: true,
      price_band: 2,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects restaurant with invalid city or out-of-range coordinates", () => {
    const badCity = restaurantRecordSchema.safeParse({
      id: "R001",
      name: "Test",
      city: "Kolkata",
      cuisine: "South Indian",
      description: "desc",
      lat: 22.5,
      lng: 88.3,
      rating: 4.0,
      open_hours: "10:00-23:00",
      is_open: true,
      price_band: 2,
    });
    expect(badCity.success).toBe(false);

    const badCoords = restaurantRecordSchema.safeParse({
      id: "R001",
      name: "Test",
      city: "Bengaluru",
      cuisine: "South Indian",
      description: "desc",
      lat: 120,
      lng: 77.6,
      rating: 4.0,
      open_hours: "10:00-23:00",
      is_open: true,
      price_band: 2,
    });
    expect(badCoords.success).toBe(false);
  });

  it("accepts dish spice_level 0 and rejects negative or non-integer prices", () => {
    const mild = dishRecordSchema.safeParse({
      id: "D0013",
      restaurant_id: "R001",
      name: "Idli Sambar (Regular)",
      veg_type: "veg",
      jain_friendly: true,
      spice_level: 0,
      allergens: [],
      price: 286,
      prep_minutes: 12,
      rating: 4.2,
    });
    expect(mild.success).toBe(true);

    const badSpice = dishRecordSchema.safeParse({
      id: "D0013",
      restaurant_id: "R001",
      name: "Test",
      veg_type: "veg",
      jain_friendly: false,
      spice_level: 6,
      allergens: [],
      price: 200,
      prep_minutes: 12,
      rating: 4.2,
    });
    expect(badSpice.success).toBe(false);

    const floatPrice = dishRecordSchema.safeParse({
      id: "D0013",
      restaurant_id: "R001",
      name: "Test",
      veg_type: "veg",
      jain_friendly: false,
      spice_level: 2,
      allergens: [],
      price: 199.5,
      prep_minutes: 12,
      rating: 4.2,
    });
    expect(floatPrice.success).toBe(false);
  });

  it("rejects orphan dishes, duplicate IDs, and non-veg jain_friendly dishes", () => {
    const result = validateOfficialDataset({
      restaurants: [
        {
          id: "R001",
          name: "One",
          city: "Bengaluru",
          cuisine: "South Indian",
          description: "desc",
          lat: 12.97,
          lng: 77.59,
          rating: 4.5,
          open_hours: "10:00-23:00",
          is_open: true,
          price_band: 2,
        },
        {
          id: "R001",
          name: "Dup",
          city: "Bengaluru",
          cuisine: "South Indian",
          description: "desc",
          lat: 12.97,
          lng: 77.59,
          rating: 4.5,
          open_hours: "10:00-23:00",
          is_open: true,
          price_band: 2,
        },
      ],
      dishes: [
        {
          id: "D0001",
          restaurant_id: "R999",
          name: "Orphan",
          veg_type: "veg",
          jain_friendly: false,
          spice_level: 2,
          allergens: [],
          price: 150,
          prep_minutes: 10,
          rating: 4.0,
        },
        {
          id: "D0002",
          restaurant_id: "R001",
          name: "Bad Jain",
          veg_type: "nonveg",
          jain_friendly: true,
          spice_level: 2,
          allergens: [],
          price: 250,
          prep_minutes: 10,
          rating: 4.0,
        },
      ],
      intents: [],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("Duplicate restaurant ID"))).toBe(
      true,
    );
    expect(result.errors.some((e) => e.includes("orphan dishes"))).toBe(true);
    expect(result.errors.some((e) => e.includes("jain_friendly"))).toBe(true);
  });
});

describe("official local dataset", () => {
  it("passes complete validation with exact expected counts", async () => {
    const result = await loadAndValidateOfficialDataset();
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.stats?.restaurantCount).toBe(120);
    expect(result.stats?.dishCount).toBe(3000);
    expect(result.stats?.intentCount).toBe(40);
    expect(result.stats?.closedRestaurants).toBe(9);
    expect(result.stats?.spiceLevels["0"]).toBe(430);
    expect(result.stats?.duplicateDishNamePairs).toBe(739);
  });
});
