import { describe, expect, it } from "vitest";
import { resolveFoodImage } from "@/lib/food/food-image-resolver";

describe("Food image resolver (unit)", () => {
  it("never displays curry images for desserts even with savory cuisine labels", () => {
    for (const [dish, cuisine] of [
      ["Gulab Jamun (Regular)", "North Indian"],
      ["Rasmalai", "Bengali"],
      ["Mysore Pak", "South Indian"],
      ["Kheer", "Mughlai"],
      ["Payasam", "South Indian"],
      ["Chocolate Brownie", "Cafe"],
    ] as const) {
      const resolved = resolveFoodImage(dish, cuisine);
      expect(resolved.src, `Wrong image for ${dish}`).toBe(
        "/images/food/gulab-jamun.jpg",
      );
      expect(resolved.src).not.toContain("curry");
    }
  });

  it("maps signature Indian dishes to matching local photos", () => {
    expect(resolveFoodImage("Mysore Masala Dosa", "South Indian").src).toBe(
      "/images/food/masala-dosa.jpg",
    );
    expect(resolveFoodImage("Hyderabadi Chicken Biryani", "Biryani").src).toBe(
      "/images/food/biryani.jpg",
    );
    expect(resolveFoodImage("Pani Puri (Regular)", "Chaat").src).toBe(
      "/images/food/pani-puri.jpg",
    );
    expect(resolveFoodImage("Kadai Paneer", "North Indian").src).toBe(
      "/images/food/paneer-tikka.jpg",
    );
    expect(resolveFoodImage("Chole Bhature", "North Indian").src).toBe(
      "/images/food/chole-bhature.jpg",
    );
    expect(resolveFoodImage("Idli Sambar", "South Indian").src).toBe(
      "/images/food/idli-sambar.jpg",
    );
  });
});
