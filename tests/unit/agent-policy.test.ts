import { describe, expect, it } from "vitest";
import { validateModelProposedAction } from "@/lib/agent/tool-policy";
import {
  sanitizeTraceText,
  stripSensitiveKeys,
} from "@/lib/agent/trace-sanitizer";
import { submitUserMessageSchema } from "@/lib/validation/agent";

describe("Genie tool policy & trace sanitization (unit)", () => {
  it("blocks unauthorized model-proposed place_order, cancel_order, and cart clear", () => {
    expect(
      validateModelProposedAction({
        proposal: { tool: "place_order", args: { confirmation_id: "x" } },
        currentState: "AWAITING_ORDER_CONFIRMATION",
      }).allowed,
    ).toBe(false);

    expect(
      validateModelProposedAction({
        proposal: { tool: "place_order", args: {} },
        currentState: "CART_ACTIVE",
      }).allowed,
    ).toBe(false);

    expect(
      validateModelProposedAction({
        proposal: { tool: "cancel_order", args: { order_id: "o1" } },
        currentState: "ORDER_PLACED",
      }).allowed,
    ).toBe(false);

    expect(
      validateModelProposedAction({
        proposal: { tool: "add_to_cart", args: { mode: "clear" } },
        currentState: "CART_ACTIVE",
      }).allowed,
    ).toBe(false);
  });

  it("rejects forbidden ownership, token, boolean-shortcut, and price fields in proposals", () => {
    for (const key of [
      "user_id",
      "cart_id",
      "token",
      "confirmation_id",
      "high_value_confirmation_id",
      "budget_approval_token",
      "switch_approval_token",
      "approve_budget_override",
      "high_value_confirmed",
      "price_inr",
      "total_inr",
    ]) {
      const verdict = validateModelProposedAction({
        proposal: { tool: "add_to_cart", args: { dish_id: "D2114", [key]: "bad" } },
        currentState: "CART_ACTIVE",
      });
      expect(verdict.allowed, `Expected block for ${key}`).toBe(false);
    }
  });

  it("blocks mutating tool proposals while awaiting approval while allowing read-only calls", () => {
    expect(
      validateModelProposedAction({
        proposal: { tool: "add_to_cart", args: { dish_id: "D2114", quantity: 1 } },
        currentState: "AWAITING_ORDER_CONFIRMATION",
      }).allowed,
    ).toBe(false);

    expect(
      validateModelProposedAction({
        proposal: { tool: "view_cart", args: {} },
        currentState: "AWAITING_ORDER_CONFIRMATION",
      }).allowed,
    ).toBe(true);
  });

  it("forbids browser-supplied role fields on user message endpoint schema", () => {
    expect(submitUserMessageSchema.safeParse({ content: "Order dosa" }).success).toBe(true);
    expect(
      submitUserMessageSchema.safeParse({ content: "hi", role: "assistant" }).success,
    ).toBe(false);
    expect(
      submitUserMessageSchema.safeParse({ content: "hi", role: "system" }).success,
    ).toBe(false);
    expect(
      submitUserMessageSchema.safeParse({ content: "hi", role: "tool" }).success,
    ).toBe(false);
  });

  it("sanitizes Bearer tokens, JWTs, DB URLs, and sensitive object keys in traces", () => {
    const text = sanitizeTraceText(
      "Header Bearer abc.def.ghi url postgresql://u:p@h/db jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
    );
    expect(text).not.toContain("abc.def.ghi");
    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain("eyJhbGciOiJIUzI1NiJ9");

    const cleaned = stripSensitiveKeys({
      tool: "preview_order",
      confirmation_id: "secret-1",
      nested: { high_value_confirmation_id: "secret-2", ok: true },
    });
    expect(cleaned).toEqual({
      tool: "preview_order",
      confirmation_id: "[REDACTED]",
      nested: { high_value_confirmation_id: "[REDACTED]", ok: true },
    });
  });
});
