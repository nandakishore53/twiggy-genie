import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { createConversation } from "@/lib/agent/conversation-service";
import { processGenieTurn, type AgentTurnPlanner } from "@/lib/agent/controller";
import { addItem } from "@/lib/commerce/cart-service";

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

const mcpEndpointUrl = process.env.AGENT_TEST_MCP_URL?.trim();
const hasRequirements = Boolean(testDatabaseUrl && mcpEndpointUrl);

describe.skipIf(!hasRequirements)(
  "Phase 4A — ApprovalController over live /mcp (HV, Budget, Switch, Stale Cart, Concurrency)",
  () => {
    const createdUserIds: string[] = [];

    async function createUser(budget: number | null = null): Promise<AuthenticatedUser> {
      const db = getDb();
      const u = await db.user.create({
        data: {
          name: `AgentAppr ${crypto.randomBytes(3).toString("hex")}`,
          email: `${crypto.randomBytes(5).toString("hex")}@test.local`,
          userType: "STANDARD",
          isEvalUser: false,
          diet: "veg",
          allergens: ["peanut"],
          defaultBudgetInr: budget,
          city: "Bengaluru",
          addresses: {
            create: {
              label: "Home",
              street: "MG Road",
              city: "Bengaluru",
              lat: 12.96801,
              lng: 77.5871,
              isDefault: true,
            },
          },
          cart: { create: {} },
        },
        include: { addresses: { where: { isDefault: true }, take: 1 } },
      });
      createdUserIds.push(u.id);
      const { addresses, ...rest } = u;
      return { ...rest, defaultAddress: addresses[0] ?? null };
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
        await db.pendingAction.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.conversation.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.address.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("enforces two distinct approvals for high-value ₹2176 order and blocks replayed stage-1 message", async () => {
      const db = getDb();
      const user = await createUser(null);
      const conv = await createConversation(user.id, "HV test");

      const planner: AgentTurnPlanner = {
        async planProposals() {
          return {
            proposals: [
              { tool: "add_to_cart", args: { dish_id: "D2114", quantity: 8 } },
              { tool: "preview_order", args: {} },
            ],
          };
        },
      };

      const t1 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "Order 8 dosas",
        clientMessageId: "hv-1",
        planner,
        mcpEndpointUrl,
      });
      expect(t1.state).toBe("AWAITING_ORDER_CONFIRMATION");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // First approval -> transitions to AWAITING_HIGH_VALUE_CONFIRMATION, 0 orders!
      const t2 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "hv-2",
        mcpEndpointUrl,
      });
      expect(t2.state).toBe("AWAITING_HIGH_VALUE_CONFIRMATION");
      expect(t2.pendingAction?.actionType).toBe("HIGH_VALUE_CONFIRMATION");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Replaying hv-2 MUST NOT satisfy stage 2!
      const replay = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "hv-2",
        mcpEndpointUrl,
      });
      expect(replay.duplicateTurn).toBe(true);
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Conditional approval MUST invalidate the pending preview AND server confirmation
      // so a subsequent bare "confirm" CANNOT authorize the obsolete order!
      const cond = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes, if it is under 200",
        clientMessageId: "hv-cond",
        mcpEndpointUrl,
      });
      expect(cond.state).toBe("CART_ACTIVE");
      expect(cond.pendingAction).toBeNull();
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Bare "confirm" after invalidated preview MUST NOT place an order!
      const afterCond = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "confirm",
        clientMessageId: "hv-after-cond",
        planner: {
          async planProposals() {
            return { proposals: [] };
          },
        },
        mcpEndpointUrl,
      });
      expect(afterCond.state).not.toBe("ORDER_PLACED");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Fresh preview + two distinct unconditional approvals -> places exactly 1 order!
      const freshPrev = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "preview again",
        clientMessageId: "hv-fresh-prev",
        planner: {
          async planProposals() {
            return { proposals: [{ tool: "preview_order", args: {} }] };
          },
        },
        mcpEndpointUrl,
      });
      expect(freshPrev.state).toBe("AWAITING_ORDER_CONFIRMATION");

      const stage1 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "hv-fresh-1",
        mcpEndpointUrl,
      });
      expect(stage1.state).toBe("AWAITING_HIGH_VALUE_CONFIRMATION");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      const t3 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "confirm",
        clientMessageId: "hv-3",
        mcpEndpointUrl,
      });
      expect(t3.state).toBe("ORDER_PLACED");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(1);
    }, 150_000);

    it("handles budget override decline + approve without modifying permanent profile budget", async () => {
      const db = getDb();
      const user = await createUser(500);
      const conv = await createConversation(user.id, "Budget test");

      const planner: AgentTurnPlanner = {
        async planProposals() {
          return {
            proposals: [
              { tool: "add_to_cart", args: { dish_id: "D2114", quantity: 2 } },
            ],
          };
        },
      };

      const t1 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "Add 2 dosas",
        clientMessageId: "b1",
        planner,
        mcpEndpointUrl,
      });
      expect(t1.state).toBe("AWAITING_BUDGET_APPROVAL");
      expect(t1.pendingAction?.actionType).toBe("BUDGET_OVERRIDE");

      // Decline preserves empty cart
      const t2 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "no",
        clientMessageId: "b2",
        mcpEndpointUrl,
      });
      expect(t2.pendingAction).toBeNull();
      expect(await db.cartItem.count({ where: { cart: { userId: user.id } } })).toBe(0);

      // Fresh challenge + approve succeeds, permanent budget stays 500
      const t3 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "Add 2 dosas again",
        clientMessageId: "b3",
        planner,
        mcpEndpointUrl,
      });
      expect(t3.state).toBe("AWAITING_BUDGET_APPROVAL");

      const t4 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "b4",
        mcpEndpointUrl,
      });
      expect(t4.state).toBe("CART_ACTIVE");
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).defaultBudgetInr).toBe(500);
    }, 150_000);

    it("handles restaurant switching decline/approve, cross-conversation stale cart invalidation & concurrent approval race", async () => {
      const db = getDb();
      const user = await createUser(null);
      const conv1 = await createConversation(user.id, "Conv 1");
      const conv2 = await createConversation(user.id, "Conv 2");

      await addItem(user, { dishId: "D2114", quantity: 1 });

      // Cross-restaurant switch in conv1 -> decline preserves D2114
      const switchPlanner: AgentTurnPlanner = {
        async planProposals() {
          return {
            proposals: [
              { tool: "add_to_cart", args: { dish_id: "D2707", quantity: 1 } },
            ],
          };
        },
      };
      const s1 = await processGenieTurn({
        user,
        conversationId: conv1.id,
        userMessage: "Add pani puri from R109",
        clientMessageId: "s1",
        planner: switchPlanner,
        mcpEndpointUrl,
      });
      expect(s1.state).toBe("AWAITING_RESTAURANT_SWITCH");

      const sDecline = await processGenieTurn({
        user,
        conversationId: conv1.id,
        userMessage: "no thanks",
        clientMessageId: "s2",
        mcpEndpointUrl,
      });
      expect(sDecline.state).toBe("CART_ACTIVE");

      // Preview in conv1, then mutate cart directly -> conv1 pending approval MUST invalidate!
      const prevPlanner: AgentTurnPlanner = {
        async planProposals() {
          return { proposals: [{ tool: "preview_order", args: {} }] };
        },
      };
      const p1 = await processGenieTurn({
        user,
        conversationId: conv1.id,
        userMessage: "preview",
        clientMessageId: "p1",
        planner: prevPlanner,
        mcpEndpointUrl,
      });
      expect(p1.state).toBe("AWAITING_ORDER_CONFIRMATION");

      // Mutate cart outside conv1 (simulating conv2 modifying shared cart)
      await addItem(user, { dishId: "D2114", quantity: 1 });
      const staleTry = await processGenieTurn({
        user,
        conversationId: conv1.id,
        userMessage: "yes",
        clientMessageId: "p2",
        mcpEndpointUrl,
      });
      expect(staleTry.state).toBe("CART_ACTIVE");
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Simultaneous approvals in conv2 -> at most 1 order created!
      await processGenieTurn({
        user,
        conversationId: conv2.id,
        userMessage: "preview",
        clientMessageId: "c2-p1",
        planner: prevPlanner,
        mcpEndpointUrl,
      });
      await Promise.all([
        processGenieTurn({
          user,
          conversationId: conv2.id,
          userMessage: "yes",
          clientMessageId: "c2-race-1",
          mcpEndpointUrl,
        }),
        processGenieTurn({
          user,
          conversationId: conv2.id,
          userMessage: "yes",
          clientMessageId: "c2-race-2",
          mcpEndpointUrl,
        }),
      ]);
      expect(await db.order.count({ where: { userId: user.id } })).toBe(1);
    }, 180_000);
  },
);
