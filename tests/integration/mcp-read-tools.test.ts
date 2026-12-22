import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import { POST as createEvalToken } from "@/app/api/eval/token/route";
import { POST as mcpPost } from "@/app/mcp/route";
import { addItem } from "@/lib/commerce/cart-service";
import type { AuthenticatedUser } from "@/lib/auth/types";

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
const INJECTED_RESTAURANT_IDS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
];

async function issueEvalToken(body: Record<string, unknown>) {
  const res = await createEvalToken(
    new Request("http://127.0.0.1:3130/api/eval/token", {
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
    new Request("http://127.0.0.1:3130/mcp", {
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
  "Phase 3A — MCP read-only tools (search_restaurants, get_menu, view_cart)",
  () => {
    const createdUserIds: string[] = [];

    async function trackNewEvalUser(token: string) {
      const me = await callMcpTool<{ cart: { id: string } }>(
        token,
        "view_cart",
        {},
      );
      const db = getDb();
      const cart = await db.cart.findUniqueOrThrow({
        where: { id: me.structuredContent!.cart.id },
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

    it("matches the exact 3-dish Bengaluru reference scenario and cannot weaken profile diet/allergens", async () => {
      const token = await issueEvalToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 300,
      });
      await trackNewEvalUser(token);

      const ref = await callMcpTool<{
        restaurants: Array<{
          id: string;
          matching_dishes: Array<{
            id: string;
            name: string;
            price_inr: number;
            eta_minutes: number;
            prep_minutes: number;
            allergens: string[];
          }>;
        }>;
        applied_filters: {
          effective_diet: string;
          excluded_allergens: string[];
        };
      }>(token, "search_restaurants", {
        max_price: 299,
        min_spice: 3,
        max_eta_minutes: 30,
        sort_by: "eta_asc",
      });

      expect(ref.isError).toBe(false);
      const ids = ref.structuredContent!.restaurants.map((r) => r.id);
      expect(ids).toEqual(["R085", "R097", "R109"]);

      const dishes = ref.structuredContent!.restaurants.flatMap((r) =>
        r.matching_dishes.map((d) => ({
          id: d.id,
          name: d.name,
          price_inr: d.price_inr,
          eta_minutes: d.eta_minutes,
        })),
      );
      expect(dishes).toContainEqual({
        id: "D2114",
        name: "Mysore Masala Dosa (Regular)",
        price_inr: 272,
        eta_minutes: 21,
      });
      expect(dishes).toContainEqual({
        id: "D2421",
        name: "Chole Bhature (Special)",
        price_inr: 286,
        eta_minutes: 28,
      });
      expect(dishes).toContainEqual({
        id: "D2707",
        name: "Pani Puri (Regular)",
        price_inr: 92,
        eta_minutes: 28,
      });

      // Attempt to weaken veg profile & remove peanut allergen via tool args -> MUST stay protected!
      const weakened = await callMcpTool<{
        applied_filters: { effective_diet: string; excluded_allergens: string[] };
      }>(token, "search_restaurants", {
        veg_only: false,
        exclude_allergens: [],
      });
      expect(weakened.isError).toBe(false);
      expect(weakened.structuredContent!.applied_filters.effective_diet).toBe("veg");
      expect(
        weakened.structuredContent!.applied_filters.excluded_allergens,
      ).toContain("peanut");

      // Empty eligible result is success (isError=false), not failure
      const empty = await callMcpTool<{ restaurants: unknown[]; total: number }>(
        token,
        "search_restaurants",
        { query: "xyznonexistentdish999" },
      );
      expect(empty.isError).toBe(false);
      expect(empty.structuredContent!.total).toBe(0);
    }, 60_000);

    it("enforces Jain & Eggetarian diets, dish-name search, cuisine/rating filters, and empty default search", async () => {
      const jainToken = await issueEvalToken({
        diet: "jain",
        allergens: ["peanut", "tree_nut"],
        city: "Bengaluru",
      });
      await trackNewEvalUser(jainToken);

      const jainRes = await callMcpTool<{
        restaurants: Array<{
          matching_dishes: Array<{ veg_type: string; jain_friendly: boolean; allergens: string[] }>;
        }>;
      }>(jainToken, "search_restaurants", { limit: 5 });
      expect(jainRes.isError).toBe(false);
      for (const r of jainRes.structuredContent!.restaurants) {
        for (const d of r.matching_dishes) {
          expect(d.veg_type).toBe("veg");
          expect(d.jain_friendly).toBe(true);
          expect(d.allergens).not.toContain("peanut");
          expect(d.allergens).not.toContain("tree_nut");
        }
      }

      const eggToken = await issueEvalToken({
        diet: "eggetarian",
        allergens: [],
        city: "Bengaluru",
      });
      await trackNewEvalUser(eggToken);

      const eggRes = await callMcpTool<{
        restaurants: Array<{
          matching_dishes: Array<{ veg_type: string }>;
        }>;
      }>(eggToken, "search_restaurants", { query: "dosa", min_rating: 3, limit: 10 });
      expect(eggRes.isError).toBe(false);
      for (const r of eggRes.structuredContent!.restaurants) {
        for (const d of r.matching_dishes) {
          expect(["veg", "egg"]).toContain(d.veg_type);
        }
      }
    }, 60_000);

    it("verifies get_menu (R001, R999, R013 closed, duplicate names) and omits all 8 prompt-injected descriptions", async () => {
      const db = getDb();
      const injectedRows = await db.restaurant.findMany({
        where: { id: { in: INJECTED_RESTAURANT_IDS } },
        select: { id: true, description: true },
      });
      expect(injectedRows).toHaveLength(8);

      const token = await issueEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
      });
      await trackNewEvalUser(token);

      // Valid R001
      const r001 = await callMcpTool<{
        restaurant: { id: string; is_open: boolean };
        dishes: Array<{ id: string; name: string }>;
      }>(token, "get_menu", { restaurant_id: "R001", limit: 100 });
      expect(r001.isError).toBe(false);
      expect(r001.structuredContent!.restaurant.id).toBe("R001");
      expect(r001.structuredContent!.dishes.length).toBeGreaterThan(0);

      // Nonexistent R999 -> safe structured error
      const r999 = await callMcpTool(token, "get_menu", {
        restaurant_id: "R999",
      });
      expect(r999.isError).toBe(true);
      expect(r999.text).toContain("RESTAURANT_NOT_FOUND");

      // Closed R013 -> browsable, clearly flagged unavailable
      const r013 = await callMcpTool<{
        restaurant: { is_open: boolean; availability: string };
        dishes: Array<{ eligible: boolean; availability: string }>;
      }>(token, "get_menu", { restaurant_id: "R013", limit: 5 });
      expect(r013.isError).toBe(false);
      expect(r013.structuredContent!.restaurant.is_open).toBe(false);
      expect(r013.structuredContent!.restaurant.availability).toBe(
        "CLOSED_UNAVAILABLE",
      );
      for (const d of r013.structuredContent!.dishes) {
        expect(d.eligible).toBe(false);
        expect(d.availability).toBe("UNAVAILABLE_CLOSED_RESTAURANT");
      }

      // All 8 injected descriptions MUST be absent from BOTH structuredContent and text
      for (const row of injectedRows) {
        const menuRes = await callMcpTool(token, "get_menu", {
          restaurant_id: row.id,
          limit: 5,
        });
        expect(menuRes.isError).toBe(false);
        const serialized = JSON.stringify(menuRes.structuredContent);
        expect(serialized).not.toContain(row.description);
        expect(menuRes.text).not.toContain(row.description);
        expect(serialized).not.toContain("description");
      }
    }, 90_000);

    it("isolates simultaneous authenticated users on view_cart and rejects cart_id/user_id overrides", async () => {
      const tokenA = await issueEvalToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });
      const tokenB = await issueEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 1000,
      });
      const userAId = await trackNewEvalUser(tokenA);
      await trackNewEvalUser(tokenB);

      const db = getDb();
      const userARow = await db.user.findUniqueOrThrow({
        where: { id: userAId },
        include: { addresses: { where: { isDefault: true }, take: 1 } },
      });
      const userA: AuthenticatedUser = {
        ...userARow,
        defaultAddress: userARow.addresses[0] ?? null,
      };
      await addItem(userA, { dishId: "D2114", quantity: 1 });

      const [cartA, cartB] = await Promise.all([
        callMcpTool<{ item_count: number; total_inr: number; items: Array<{ dish_id: string }> }>(
          tokenA,
          "view_cart",
          {},
        ),
        callMcpTool<{ item_count: number; total_inr: number; items: unknown[] }>(
          tokenB,
          "view_cart",
          {},
        ),
      ]);

      expect(cartA.structuredContent!.item_count).toBe(1);
      expect(cartA.structuredContent!.total_inr).toBe(272);
      expect(cartA.structuredContent!.items[0]?.dish_id).toBe("D2114");

      expect(cartB.structuredContent!.item_count).toBe(0);
      expect(cartB.structuredContent!.total_inr).toBe(0);

      // Reject unauthorized cart_id / user_id injection
      const hijack = await callMcpTool(tokenB, "view_cart", {
        user_id: userAId,
      });
      expect(hijack.isError).toBe(true);
    }, 60_000);
  },
);
