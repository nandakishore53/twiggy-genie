import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import {
  createConversation,
  deleteConversation,
  getConversationForUser,
  listConversationMessages,
  listConversations,
  updateConversation,
} from "@/lib/agent/conversation-service";
import { processGenieTurn, type AgentTurnPlanner } from "@/lib/agent/controller";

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
  "Phase 4A — Genie controller over live /mcp Streamable HTTP (normal checkout & isolation)",
  () => {
    const createdUserIds: string[] = [];

    async function createUser(options?: {
      diet?: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens?: string[];
      budget?: number | null;
    }): Promise<AuthenticatedUser> {
      const db = getDb();
      const u = await db.user.create({
        data: {
          name: `AgentMcp ${crypto.randomBytes(3).toString("hex")}`,
          email: `${crypto.randomBytes(5).toString("hex")}@test.local`,
          userType: "STANDARD",
          isEvalUser: false,
          diet: options?.diet ?? "veg",
          allergens: options?.allergens ?? ["peanut"],
          defaultBudgetInr: options?.budget ?? 300,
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

    it("executes normal checkout via real /mcp using short-lived internal bearer token with zero raw token leakage", async () => {
      const db = getDb();
      const user = await createUser({ diet: "veg", allergens: ["peanut"], budget: 300 });
      const conv = await createConversation(user.id, "Dosa order");

      // Turn 1: scripted planner proposes search -> add -> preview (must STOP before place_order!)
      const turn1Planner: AgentTurnPlanner = {
        async planProposals() {
          return {
            proposals: [
              {
                tool: "search_restaurants",
                args: { max_price: 299, min_spice: 3, max_eta_minutes: 30, sort_by: "eta_asc" },
              },
              {
                tool: "add_to_cart",
                args: { dish_id: "D2114", quantity: 1 },
              },
              {
                tool: "preview_order",
                args: {},
              },
            ],
          };
        },
      };

      const turn1 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "Order something spicy veg under 300, no peanuts",
        clientMessageId: "m1",
        planner: turn1Planner,
        mcpEndpointUrl,
      });

      expect(turn1.state).toBe("AWAITING_ORDER_CONFIRMATION");
      expect(turn1.pendingAction?.actionType).toBe("ORDER_CONFIRMATION");
      // ZERO orders before separate explicit user approval!
      expect(await db.order.count({ where: { userId: user.id } })).toBe(0);

      // Duplicate turn with same clientMessageId MUST be blocked
      const dup = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "Order something spicy veg under 300, no peanuts",
        clientMessageId: "m1",
        planner: turn1Planner,
        mcpEndpointUrl,
      });
      expect(dup.duplicateTurn).toBe(true);

      // Turn 2: genuine separate authenticated "yes" approves and places order via /mcp
      const turn2 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "m2",
        mcpEndpointUrl,
      });
      expect(turn2.state).toBe("ORDER_PLACED");
      expect(turn2.pendingAction).toBeNull();
      expect(await db.order.count({ where: { userId: user.id } })).toBe(1);

      // Turn 3: replayed "yes" without pending action MUST NOT create a second order
      const turn3 = await processGenieTurn({
        user,
        conversationId: conv.id,
        userMessage: "yes",
        clientMessageId: "m3",
        mcpEndpointUrl,
      });
      expect(await db.order.count({ where: { userId: user.id } })).toBe(1);
      expect(turn3.state).toBe("ORDER_PLACED");

      // Verify zero raw confirmation IDs or bearer JWTs leaked into stored messages or traces!
      const msgs = await listConversationMessages(user.id, conv.id, { page: 1, limit: 50 });
      const dump = JSON.stringify(msgs.messages);
      expect(dump).not.toContain("eyJ");
      expect(dump).not.toContain("Bearer ");
      expect(dump).not.toContain("confirmation_id");
    }, 120_000);

    it("enforces conversation CRUD ownership and blocks cross-user reads/updates/deletes", async () => {
      const userA = await createUser();
      const userB = await createUser();
      const convA = await createConversation(userA.id, "A private chat");

      await updateConversation(userA.id, convA.id, { title: "Renamed" });
      expect((await listConversations(userA.id, { page: 1, limit: 10 })).conversations[0]?.title).toBe("Renamed");

      await expect(getConversationForUser(userB.id, convA.id)).rejects.toThrow();
      await expect(updateConversation(userB.id, convA.id, { title: "Hack" })).rejects.toThrow();
      await expect(deleteConversation(userB.id, convA.id)).rejects.toThrow();
      await expect(
        listConversationMessages(userB.id, convA.id, { page: 1, limit: 10 }),
      ).rejects.toThrow();

      await deleteConversation(userA.id, convA.id);
      await expect(getConversationForUser(userA.id, convA.id)).rejects.toThrow();
    }, 60_000);
  },
);
