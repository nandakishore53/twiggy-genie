import { describe, expect, it } from "vitest";
import { formatBudgetApprovalPrompt } from "@/lib/agent/response-mapper";

/**
 * Distinguishes an explicit JSON `null` from a missing (`undefined`) field.
 * Regression guard for the Phase 4B.1 Scenario F harness omission bug.
 */
function hasExplicitNullField(
  obj: Record<string, unknown>,
  key: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] === null;
}

describe("User-facing response formatting & Scenario F null-field regression (unit)", () => {
  it("formats natural budget approval prompt with dish name and original strict budget", () => {
    const msg = formatBudgetApprovalPrompt({
      currentBudgetInr: 299,
      proposedTotalInr: 544,
      exceededByInr: 245,
      dishId: "D2114",
      dishName: "Mysore Masala Dosa (Regular)",
      quantity: 2,
      strictUnderBudgetInr: 300,
    });
    expect(msg).toContain("Two Mysore Masala Dosas would cost ₹544.");
    expect(msg).toContain("stay under ₹300");
    expect(msg).not.toContain("D2114");
    expect(msg).not.toContain("299");
  });

  it("supports Hinglish budget approval phrasing without exposing internal IDs", () => {
    const msg = formatBudgetApprovalPrompt({
      currentBudgetInr: 299,
      proposedTotalInr: 544,
      exceededByInr: 245,
      dishId: "D2114",
      dishName: "Mysore Masala Dosa (Regular)",
      quantity: 2,
      strictUnderBudgetInr: 300,
      isHinglish: true,
    });
    expect(msg).toContain("Two Mysore Masala Dosas");
    expect(msg).toContain("₹300 ke andar");
    expect(msg).not.toContain("D2114");
  });

  it("distinguishes explicit null from missing/undefined fields (Scenario F regression)", () => {
    expect(hasExplicitNullField({ pendingAction: null }, "pendingAction")).toBe(
      true,
    );
    expect(hasExplicitNullField({}, "pendingAction")).toBe(false);
    expect(
      hasExplicitNullField({ pendingAction: undefined }, "pendingAction"),
    ).toBe(false);
  });
});
