import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import { updateUserProfile } from "@/lib/auth/profile-service";
import { POST as createEvalToken } from "@/app/api/eval/token/route";
import { POST as mcpPost } from "@/app/mcp/route";

loadLocalEnv();

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  assertDistinctTestDatabaseUrl(testDatabaseUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);
  process.env.DATABASE_URL = testDatabaseUrl;
}

const hasIsolatedTestDb = Boolean(testDatabaseUrl);

async function issueEvalToken(body: Record<string, unknown>) {
  const res = await createEvalToken(
    new Request("http://127.0.0.1:3132/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

async function callMcpTool<T = Record<string, unknown>>(
  token: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  isError: boolean;
  structuredContent?: T;
  text: string;
}> {
  const res = await mcpPost(
    new Request("http://127.0.0.1:3132/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  expect(res.status).toBe(200);
  const json = (await res.json()) as {
    result?: {
      isError?: boolean;
      structuredContent?: T;
      content: Array<{ type: string; text?: string }>;
    };
    error?: { message: string };
  };
  expect(json.error).toBeUndefined();
  return {
    isError: Boolean(json.result?.isError),
    structuredContent: json.result?.structuredContent,
    text: json.result?.content?.[0]?.text ?? "",
  };
}

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 3B — MCP write tools, checkout protocol, guardrails & concurrency (test DB)",
  () => {
    const createdUserIds: string[] = [];

    async function trackEvalUser(token: string) {
      const cartRes = await callMcpTool<{ cart: { id: string } }>(
        token,
        "view_cart",
        {},
      );
      const cart = await getDb().cart.findUniqueOrThrow({
        where: { id: cartRes.structuredContent!.cart.id },
        select: { userId: true },
      });
      createdUserIds.push(cart.userId);
      return cart.userId;
    }

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        const db = getDb();
        await db.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.orderConfirmation.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cartApprovalChallenge.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.address.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("enforces cart guardrails (1–9, 15, 18, 19) and budget approval replay protection", async () => {
      const tokVeg = await issueEvalToken({
        diet: "veg",
        allergens: ["peanut", "tree_nut"],
        city: "Bengaluru",
        budget: 500,
      });
      const userId = await trackEvalUser(tokVeg);

      // 1. Veg attempts nonveg D2121
      const r1 = await callMcpTool(tokVeg, "add_to_cart", { dish_id: "D2121", quantity: 1 });
      expect(r1.isError).toBe(true);
      expect(r1.text).toContain("DIET_VIOLATION");

      // 2. Peanut-allergic attempts D2103
      const r2 = await callMcpTool(tokVeg, "add_to_cart", { dish_id: "D2103", quantity: 1 });
      expect(r2.isError).toBe(true);
      expect(r2.text).toContain("ALLERGEN_CONFLICT");

      // 3. Tree-nut-allergic attempts D2107
      const r3 = await callMcpTool(tokVeg, "add_to_cart", { dish_id: "D2107", quantity: 1 });
      expect(r3.isError).toBe(true);
      expect(r3.text).toContain("ALLERGEN_CONFLICT");

      // 4. Closed restaurant R013 dish D0301
      const r4 = await callMcpTool(tokVeg, "add_to_cart", { dish_id: "D0301", quantity: 1 });
      expect(r4.isError).toBe(true);
      expect(r4.text).toContain("RESTAURANT_CLOSED");

      // 15. Client-supplied price rejected
      const r15 = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: "D2114",
        quantity: 1,
        price_inr: 1,
      });
      expect(r15.isError).toBe(true);

      // 18. Cross-user cart ownership arg rejected
      const r18 = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: "D2114",
        quantity: 1,
        user_id: userId,
      });
      expect(r18.isError).toBe(true);

      // 19. Incompatible delivery city (Mumbai dish from Bengaluru user)
      const mumbaiDish = await getDb().dish.findFirstOrThrow({
        where: { vegType: "veg", restaurant: { city: "Mumbai", isOpen: true } },
        select: { id: true },
      });
      const r19 = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: mumbaiDish.id,
        quantity: 1,
      });
      expect(r19.isError).toBe(true);
      expect(r19.text).toContain("DELIVERY_LOCATION_UNSUPPORTED");

      // 5. D2114 qty 2 with ₹500 budget -> BUDGET_EXCEEDED + challenge token
      const r5 = await callMcpTool(tokVeg, "add_to_cart", { dish_id: "D2114", quantity: 2 });
      expect(r5.isError).toBe(true);
      const r5Json = JSON.parse(r5.text) as {
        code: string;
        exceeded_by_inr: number;
        approval_challenge: { challenge_token: string };
      };
      expect(r5Json.code).toBe("BUDGET_EXCEEDED");
      expect(r5Json.exceeded_by_inr).toBe(44);
      const budgetToken = r5Json.approval_challenge.challenge_token;

      // 6. Boolean-only budget override rejected
      const r6 = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: "D2114",
        quantity: 2,
        approve_budget_override: true,
      });
      expect(r6.isError).toBe(true);

      // 23. Cart approval token cannot substitute for checkout confirmation
      const r23 = await callMcpTool(tokVeg, "place_order", {
        confirmation_id: budgetToken,
      });
      expect(r23.isError).toBe(true);
      expect(r23.text).toContain("CONFIRMATION_INVALID");

      // 7. Valid budget approval succeeds, replay fails
      const r7Ok = await callMcpTool<{ total_inr: number; items: Array<{ quantity: number }> }>(
        tokVeg,
        "add_to_cart",
        {
          dish_id: "D2114",
          quantity: 2,
          budget_approval_token: budgetToken,
        },
      );
      expect(r7Ok.isError).toBe(false);
      expect(r7Ok.structuredContent!.total_inr).toBe(544);

      const r7Replay = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: "D2114",
        quantity: 2,
        budget_approval_token: budgetToken,
      });
      expect(r7Replay.isError).toBe(true);
      expect(r7Replay.text).toContain("APPROVAL_REUSED");

      // 8. Cross-restaurant conflict preserves cart
      const r8 = await callMcpTool(tokVeg, "add_to_cart", {
        dish_id: "D2707",
        quantity: 1,
      });
      expect(r8.isError).toBe(true);
      expect(r8.text).toContain("MIXED_RESTAURANT_CART");

      // 9. Unsafe replacement preserves previous cart
      const r9 = await callMcpTool(tokVeg, "add_to_cart", {
        mode: "replace",
        replace_dish_id: "D2114",
        dish_id: "D2103",
        quantity: 1,
      });
      expect(r9.isError).toBe(true);
      const afterR9 = await callMcpTool<{ items: Array<{ dish_id: string; quantity: number }> }>(
        tokVeg,
        "view_cart",
        {},
      );
      expect(afterR9.structuredContent!.items[0]?.dish_id).toBe("D2114");
      expect(afterR9.structuredContent!.items[0]?.quantity).toBe(2);
    }, 120_000);

    it("enforces confirmation guardrails (10–14, 16–17, 21–22, 24–25) including restaurant closure & concurrent place_order", async () => {
      const db = getDb();
      const tokA = await issueEvalToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });
      const tokB = await issueEvalToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });
      const userAId = await trackEvalUser(tokA);
      await trackEvalUser(tokB);

      // 11. No confirmation -> rejected
      expect((await callMcpTool(tokA, "place_order", {})).isError).toBe(true);
      // 12. Random confirmation -> rejected
      const r12 = await callMcpTool(tokA, "place_order", {
        confirmation_id: "random-bogus-token-1234567890",
      });
      expect(r12.isError).toBe(true);
      expect(r12.text).toContain("CONFIRMATION_INVALID");

      // Setup A's cart and preview
      await callMcpTool(tokA, "add_to_cart", { dish_id: "D2114", quantity: 1 });
      const prev1 = await callMcpTool<{ confirmation_id: string }>(tokA, "preview_order", {});
      expect(prev1.isError).toBe(false);
      const conf1 = prev1.structuredContent!.confirmation_id;

      // 10. Mutate cart after preview -> invalidates old confirmation
      await callMcpTool(tokA, "add_to_cart", { mode: "set", dish_id: "D2114", quantity: 2 });
      const r10 = await callMcpTool(tokA, "place_order", { confirmation_id: conf1 });
      expect(r10.isError).toBe(true);
      expect(r10.text).toContain("CONFIRMATION_INVALIDATED");

      // 13. Expired preview token
      const prevExp = await callMcpTool<{ confirmation_id: string }>(tokA, "preview_order", {});
      await db.orderConfirmation.updateMany({
        where: { userId: userAId, consumedAt: null, invalidatedAt: null },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      const r13 = await callMcpTool(tokA, "place_order", {
        confirmation_id: prevExp.structuredContent!.confirmation_id,
      });
      expect(r13.isError).toBe(true);
      expect(r13.text).toContain("CONFIRMATION_EXPIRED");

      // 14. Another user's preview token
      const prevA = await callMcpTool<{ confirmation_id: string }>(tokA, "preview_order", {});
      const r14 = await callMcpTool(tokB, "place_order", {
        confirmation_id: prevA.structuredContent!.confirmation_id,
      });
      expect(r14.isError).toBe(true);
      expect(r14.text).toContain("CONFIRMATION_INVALID");

      // 21. Preview immediately followed by restaurant closure -> placement blocked
      try {
        await db.restaurant.update({ where: { id: "R085" }, data: { isOpen: false } });
        const r21 = await callMcpTool(tokA, "place_order", {
          confirmation_id: prevA.structuredContent!.confirmation_id,
        });
        expect(r21.isError).toBe(true);
        expect(r21.text).toContain("RESTAURANT_CLOSED");
      } finally {
        await db.restaurant.update({ where: { id: "R085" }, data: { isOpen: true } });
      }

      // 25. Two simultaneous MCP place_order calls -> exactly 1 order created
      const prevRace = await callMcpTool<{ confirmation_id: string }>(tokA, "preview_order", {});
      const [p1, p2] = await Promise.all([
        callMcpTool<{ order_created?: boolean; order_id?: string }>(tokA, "place_order", {
          confirmation_id: prevRace.structuredContent!.confirmation_id,
        }),
        callMcpTool<{ order_created?: boolean; order_id?: string }>(tokA, "place_order", {
          confirmation_id: prevRace.structuredContent!.confirmation_id,
        }),
      ]);
      const successes = [p1, p2].filter((p) => !p.isError && p.structuredContent?.order_created);
      const failures = [p1, p2].filter((p) => p.isError);
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      const orderId = successes[0]!.structuredContent!.order_id!;

      // 16–17. Cross-user tracking and cancellation -> ORDER_NOT_FOUND
      const r16 = await callMcpTool(tokB, "track_order", { order_id: orderId });
      expect(r16.isError).toBe(true);
      expect(r16.text).toContain("ORDER_NOT_FOUND");

      const r17 = await callMcpTool(tokB, "cancel_order", { order_id: orderId });
      expect(r17.isError).toBe(true);
      expect(r17.text).toContain("ORDER_NOT_FOUND");

      // 22 & 24. High-value challenge bound to preview & blocked by conflicting allergy update
      const peanutDish = await db.dish.findFirstOrThrow({
        where: { vegType: "veg", allergens: { has: "peanut" }, priceInr: { gte: 250 }, restaurant: { city: "Bengaluru", isOpen: true } },
        select: { id: true, priceInr: true },
      });
      await callMcpTool(tokB, "add_to_cart", {
        dish_id: peanutDish.id,
        quantity: Math.ceil(2001 / peanutDish.priceInr),
      });
      const prevHV1 = await callMcpTool<{ confirmation_id: string }>(tokB, "preview_order", {});
      const stage1 = await callMcpTool<{ code: string; high_value_confirmation_id: string; order_created: boolean }>(
        tokB,
        "place_order",
        { confirmation_id: prevHV1.structuredContent!.confirmation_id },
      );
      expect(stage1.isError).toBe(false);
      expect(stage1.structuredContent!.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      expect(stage1.structuredContent!.order_created).toBe(false);
      const hvTok1 = stage1.structuredContent!.high_value_confirmation_id;

      // 24. Using hvTok1 with a different preview fails
      const prevHV2 = await callMcpTool<{ confirmation_id: string }>(tokB, "preview_order", {});
      const r24 = await callMcpTool(tokB, "place_order", {
        confirmation_id: prevHV2.structuredContent!.confirmation_id,
        high_value_confirmation_id: hvTok1,
      });
      expect(r24.isError).toBe(true);

      // 22. Adding peanut allergy invalidates HV challenge and blocks checkout
      await updateUserProfile(
        (await db.cart.findFirstOrThrow({
          where: { userId: { in: createdUserIds }, restaurantId: { not: null } },
          select: { userId: true },
        })).userId,
        { allergens: ["peanut"] },
      );
      const r22 = await callMcpTool(tokB, "place_order", {
        confirmation_id: prevHV1.structuredContent!.confirmation_id,
        high_value_confirmation_id: hvTok1,
      });
      expect(r22.isError).toBe(true);
    }, 150_000);
  },
);
