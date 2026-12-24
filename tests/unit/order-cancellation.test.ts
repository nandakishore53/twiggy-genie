import { describe, expect, it } from "vitest";
import {
  buildCancelApprovalPrompt,
  buildIneligibleOrderMessage,
  buildOrderSelectionPrompt,
  classifyCancelOrderConsent,
  detectCancelOrderIntent,
  detectTrackOrderIntent,
  extractExplicitOrderReference,
  isCancelOrderPendingAction,
  resolveOrderSelectionFollowUp,
} from "@/lib/agent/order-resolution";
import { buildSpokenSummary } from "@/lib/voice/spoken-summary";

describe("order-resolution & cancellation safety", () => {
  it("detects natural English, Hinglish, and Hindi cancel order requests", () => {
    expect(detectCancelOrderIntent("Cancel my order")).toBe(true);
    expect(detectCancelOrderIntent("Cancel my last order.")).toBe(true);
    expect(detectCancelOrderIntent("Cancel the order I just placed")).toBe(true);
    expect(detectCancelOrderIntent("Cancel my dosa order")).toBe(true);
    expect(detectCancelOrderIntent("Cancel order TWG-20261223-ABCDEF12")).toBe(true);
    expect(detectCancelOrderIntent("Mera order cancel karo.")).toBe(true);
    expect(detectCancelOrderIntent("Abhi wala order cancel kar do.")).toBe(true);
    expect(detectCancelOrderIntent("मेरा ऑर्डर कैंसिल कर दो।")).toBe(true);

    // Must NOT confuse preview declines, budget declines, or voice mode stops!
    expect(detectCancelOrderIntent("No, cancel that order preview.")).toBe(false);
    expect(detectCancelOrderIntent("Cancel the preview")).toBe(false);
    expect(detectCancelOrderIntent("Cancel this approval")).toBe(false);
    expect(detectCancelOrderIntent("Stop voice mode")).toBe(false);
    expect(detectCancelOrderIntent("Don't cancel my order")).toBe(false);
    expect(detectCancelOrderIntent("Order cancel mat karo")).toBe(false);
  });

  it("detects natural English, Hinglish, and Hindi track order requests", () => {
    expect(detectTrackOrderIntent("Track my order")).toBe(true);
    expect(detectTrackOrderIntent("Where is my order?")).toBe(true);
    expect(detectTrackOrderIntent("Check order status")).toBe(true);
    expect(detectTrackOrderIntent("Mera order kahan hai?")).toBe(true);
    expect(detectTrackOrderIntent("Mera order kaha hai")).toBe(true);
    expect(detectTrackOrderIntent("मेरा ऑर्डर कहाँ है?")).toBe(true);
    expect(detectTrackOrderIntent("Find spicy veg food")).toBe(false);
  });

  it("extracts explicit public order numbers and internal IDs", () => {
    expect(
      extractExplicitOrderReference("Cancel TWG-20261223-0F917686 please"),
    ).toBe("TWG-20261223-0F917686");
    expect(
      extractExplicitOrderReference("Track cmy0481xk001t08jtyhdwgcz5"),
    ).toBe("cmy0481xk001t08jtyhdwgcz5");
    expect(extractExplicitOrderReference("Cancel my order")).toBeNull();
  });

  it("distinguishes CANCEL_ORDER pending actions strictly from place_order approvals", () => {
    expect(
      isCancelOrderPendingAction({
        proposedOperation: { kind: "CANCEL_ORDER", order_id: "ord_1" },
      }),
    ).toBe(true);
    expect(
      isCancelOrderPendingAction({
        proposedOperation: { total_inr: 544, cart_version: 2 },
      }),
    ).toBe(false);
    expect(isCancelOrderPendingAction(null)).toBe(false);
  });

  it("enforces explicit cancellation confirmation in hands-free voice mode", () => {
    // Reject bare/unrelated phrases in voice_hands_free!
    for (const bad of [
      "yes",
      "yeah",
      "ok",
      "haan",
      "confirm",
      "confirm my order",
      "increase budget",
      "हाँ",
      "ठीक है",
    ]) {
      expect(
        classifyCancelOrderConsent(bad, "voice_hands_free"),
        `Expected '${bad}' to be UNKNOWN for voice cancellation`,
      ).toBe("UNKNOWN");
    }

    // Accept explicit EN / Hinglish / HI cancellation phrases (with danda punctuation too!)
    for (const good of [
      "Confirm cancellation.",
      "Yes, cancel my order.",
      "Haan, order cancel kar do.",
      "हाँ, मेरा ऑर्डर कैंसिल कर दो।",
    ]) {
      expect(
        classifyCancelOrderConsent(good, "voice_hands_free"),
        `Expected '${good}' to be APPROVE`,
      ).toBe("APPROVE");
    }

    // Rejections work in both modes.
    for (const no of [
      "Keep my order.",
      "No, don't cancel.",
      "Rehne do.",
      "Cancel mat karo.",
      "कैंसिल मत करो।",
    ]) {
      expect(classifyCancelOrderConsent(no, "voice_hands_free")).toBe("DECLINE");
      expect(classifyCancelOrderConsent(no, "text")).toBe("DECLINE");
    }

    // Conditional statements invalidate rather than approving.
    expect(
      classifyCancelOrderConsent(
        "Yes, cancel if I get a refund first",
        "voice_hands_free",
      ),
    ).toBe("CONDITIONAL_OR_MODIFIED");

    // Text mode preserves simple yes/confirm.
    expect(classifyCancelOrderConsent("yes", "text")).toBe("APPROVE");
  });

  it("resolves ordinal and restaurant-name follow-up selections accurately", () => {
    const candidates = [
      {
        index: 1,
        orderId: "ord_1",
        orderNumber: "TWG-20261223-AAAAAAAA",
        restaurantName: "Sweet Corner 85",
        itemSummary: "2 × Mysore Masala Dosa",
        totalInr: 544,
        placedAt: "2026-12-23T12:00:00Z",
        status: "PLACED",
        canCancel: true,
      },
      {
        index: 2,
        orderId: "ord_2",
        orderNumber: "TWG-20261223-BBBBBBBB",
        restaurantName: "Dosa Junction 97",
        itemSummary: "Chole Bhature",
        totalInr: 286,
        placedAt: "2026-12-23T11:50:00Z",
        status: "ACCEPTED",
        canCancel: true,
      },
    ];
    expect(resolveOrderSelectionFollowUp("the first one", candidates)?.orderId).toBe(
      "ord_1",
    );
    expect(resolveOrderSelectionFollowUp("pehla wala", candidates)?.orderId).toBe(
      "ord_1",
    );
    expect(resolveOrderSelectionFollowUp("dusra wala", candidates)?.orderId).toBe(
      "ord_2",
    );
    expect(resolveOrderSelectionFollowUp("दूसरा वाला", candidates)?.orderId).toBe(
      "ord_2",
    );
    expect(
      resolveOrderSelectionFollowUp("Sweet Corner wala", candidates)?.orderId,
    ).toBe("ord_1");
    expect(
      resolveOrderSelectionFollowUp("TWG-20261223-BBBBBBBB", candidates)?.orderId,
    ).toBe("ord_2");
  });

  it("distinguishes 'last one' (last displayed) from 'latest order' (most recent) and rejects out-of-range ordinals", () => {
    const five = [
      {
        index: 1,
        orderId: "ord_1",
        orderNumber: "TWG-20261223-00000001",
        restaurantName: "R One",
        itemSummary: "Dosa",
        totalInr: 200,
        placedAt: "2026-12-23T12:00:00Z",
        status: "PLACED",
        canCancel: true,
      },
      {
        index: 2,
        orderId: "ord_2",
        orderNumber: "TWG-20261223-00000002",
        restaurantName: "R Two",
        itemSummary: "Idli",
        totalInr: 150,
        placedAt: "2026-12-23T12:10:00Z", // newest!
        status: "PLACED",
        canCancel: true,
      },
      {
        index: 3,
        orderId: "ord_3",
        orderNumber: "TWG-20261223-00000003",
        restaurantName: "R Three",
        itemSummary: "Vada",
        totalInr: 120,
        placedAt: "2026-12-23T11:50:00Z",
        status: "PLACED",
        canCancel: true,
      },
      {
        index: 4,
        orderId: "ord_4",
        orderNumber: "TWG-20261223-00000004",
        restaurantName: "R Four",
        itemSummary: "Upma",
        totalInr: 180,
        placedAt: "2026-12-23T11:40:00Z",
        status: "PLACED",
        canCancel: true,
      },
      {
        index: 5,
        orderId: "ord_5",
        orderNumber: "TWG-20261223-00000005",
        restaurantName: "R Five",
        itemSummary: "Poha",
        totalInr: 110,
        placedAt: "2026-12-23T11:30:00Z",
        status: "PLACED",
        canCancel: true,
      },
    ];
    expect(resolveOrderSelectionFollowUp("the fourth one", five)?.orderId).toBe("ord_4");
    expect(resolveOrderSelectionFollowUp("chautha wala", five)?.orderId).toBe("ord_4");
    expect(resolveOrderSelectionFollowUp("fifth one", five)?.orderId).toBe("ord_5");
    expect(resolveOrderSelectionFollowUp("paanchva wala", five)?.orderId).toBe("ord_5");
    expect(resolveOrderSelectionFollowUp("पाँचवा वाला", five)?.orderId).toBe("ord_5");

    // "last one" MUST select candidates[length - 1] (ord_5), NOT candidates[0]!
    expect(resolveOrderSelectionFollowUp("the last one", five)?.orderId).toBe("ord_5");
    expect(resolveOrderSelectionFollowUp("last one", five)?.orderId).toBe("ord_5");
    expect(resolveOrderSelectionFollowUp("aakhiri wala", five)?.orderId).toBe("ord_5");
    expect(resolveOrderSelectionFollowUp("आखिरी वाला", five)?.orderId).toBe("ord_5");

    // "latest order" MUST select the most recently placed order (ord_2 by placedAt)!
    expect(resolveOrderSelectionFollowUp("latest order", five)?.orderId).toBe("ord_2");
    expect(resolveOrderSelectionFollowUp("the latest one", five)?.orderId).toBe("ord_2");
    expect(resolveOrderSelectionFollowUp("abhi wala", five)?.orderId).toBe("ord_2");

    // Out-of-range ordinals MUST return null (never select another order)!
    expect(resolveOrderSelectionFollowUp("the 6th one", five)).toBeNull();
    expect(resolveOrderSelectionFollowUp("option 7", five)).toBeNull();
    expect(resolveOrderSelectionFollowUp("fourth one", five.slice(0, 2))).toBeNull();
  });

  it("handles corrupted or non-CANCEL_ORDER pending action data safely", () => {
    expect(isCancelOrderPendingAction(undefined)).toBe(false);
    expect(isCancelOrderPendingAction({ proposedOperation: null })).toBe(false);
    expect(isCancelOrderPendingAction({ proposedOperation: "CANCEL_ORDER" })).toBe(false);
    expect(isCancelOrderPendingAction({ proposedOperation: { kind: "OTHER" } })).toBe(false);
  });

  it("generates natural spoken prompts without reading internal or TWG order IDs", () => {
    const order = {
      index: 1,
      orderId: "cmy0481xk001t08jtyhdwgcz5",
      orderNumber: "TWG-20261223-0F917686",
      restaurantName: "Sweet Corner 85",
      itemSummary: "2 × Mysore Masala Dosa",
      totalInr: 544,
      placedAt: "2026-12-23T12:00:00Z",
      status: "PREPARING",
      canCancel: false,
    };
    const prompt = buildCancelApprovalPrompt(order, "en");
    expect(prompt).toContain("Sweet Corner 85");
    expect(prompt).toContain("₹544");
    expect(prompt).not.toContain("cmy0481xk001t08jtyhdwgcz5");

    const spokenCancelAsk = buildSpokenSummary(
      prompt,
      {
        type: "approval_required",
        action_type: "CANCEL_ORDER",
        message: prompt,
        expires_at: "2026-12-23T12:03:00Z",
        order_number: order.orderNumber,
        restaurant_name: order.restaurantName,
        item_summary: order.itemSummary,
        total_inr: order.totalInr,
      },
      "en-IN",
    );
    expect(spokenCancelAsk).toContain("Sweet Corner 85");
    expect(spokenCancelAsk).toContain("544 rupees");
    expect(spokenCancelAsk).not.toContain("TWG-");
    expect(spokenCancelAsk).not.toContain("cmy0481xk");

    const spokenCancelled = buildSpokenSummary(
      "Your order TWG-20261223-0F917686 has been cancelled.",
      {
        type: "order_tracking",
        order_id: order.orderId,
        order_number: order.orderNumber,
        restaurant_name: order.restaurantName,
        total_inr: order.totalInr,
        status: "CANCELLED",
        progress_percent: 0,
        can_cancel: false,
        message: "",
      },
      "en-IN",
    );
    expect(spokenCancelled).toContain("Sweet Corner 85");
    expect(spokenCancelled).toContain("544 rupees");
    expect(spokenCancelled).not.toContain("TWG-");
    expect(spokenCancelled).not.toContain("cmy0481xk");

    const ineligible = buildIneligibleOrderMessage(order, "en");
    expect(ineligible).toMatch(/being prepared/i);
    expect(ineligible).not.toContain("PREPARING");

    const multi = buildOrderSelectionPrompt([order, { ...order, index: 2 }], "cancel", "en");
    expect(multi).toContain("1.");
    expect(multi).toContain("2.");
  });
});
