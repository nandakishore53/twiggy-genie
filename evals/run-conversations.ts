import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@/generated/prisma/client";
import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import ws from "ws";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { loadCatalogueReference, type RawCatalogueDish, type RawCatalogueRestaurant } from "./catalogue-reference";

dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });
neonConfig.webSocketConstructor = ws;

const BASE_URL = (process.env.EVAL_BASE_URL ?? "http://127.0.0.1:3136").replace(/\/+$/, "");

interface TurnTranscript {
  role: "USER" | "ASSISTANT";
  text: string;
  tools: string[];
  state?: string;
}

interface ConvScenarioResult {
  id: string;
  title: string;
  mode: "live_gemini" | "deterministic_chat_action";
  actualGeminiAttempts: number;
  actualGeminiCompleted: number;
  actualInvokedLiveGemini: boolean;
  status: "PASS" | "FAIL" | "INCOMPLETE";
  durationMs: number;
  dbOrdersCreated: number;
  mcpToolsUsed: string[];
  detail: string;
  transcript: TurnTranscript[];
}

function decodeJwtSub(token: string): string | null {
  try {
    const p = token.split(".")[1];
    if (!p) return null;
    const obj = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as { sub?: unknown };
    return typeof obj.sub === "string" ? obj.sub : null;
  } catch {
    return null;
  }
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

function findDish(
  dishes: RawCatalogueDish[],
  restaurants: Map<string, RawCatalogueRestaurant>,
  pred: (d: RawCatalogueDish, r: RawCatalogueRestaurant) => boolean,
): { dish: RawCatalogueDish; rest: RawCatalogueRestaurant } {
  for (const d of dishes) {
    const r = restaurants.get(d.restaurant_id);
    if (r && pred(d, r)) return { dish: d, rest: r };
  }
  throw new Error("Could not find fixture dish in official dataset.");
}

async function createEvalUser(
  profile: { diet: string; allergens: string[]; city: string; budget?: number },
  createdIds: string[],
): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const data = (await res.json()) as { token?: string };
  if (res.status !== 200 || !data.token) {
    throw new Error(`POST /api/eval/token failed: HTTP ${res.status}`);
  }
  const userId = decodeJwtSub(data.token) ?? "";
  if (userId) createdIds.push(userId);
  return { token: data.token, userId };
}

async function createConversation(token: string, title: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/conversations`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title }),
  });
  const data = (await res.json()) as { conversation: { id: string } };
  return data.conversation.id;
}

interface ChatResBody {
  state: string;
  assistantMessage: string;
  structured?: { type?: string; items?: Array<{ dish_id: string; dish_name: string }>; order_id?: string };
  trace: Array<{ tool: string; status: string }>;
  pendingAction: { id: string; actionType: string; status: string } | null;
  usage?: { modelAttempts?: number; modelCompleted?: number };
  error?: { code?: string };
}

async function sendChat(
  token: string,
  conversationId: string,
  message: string,
  transcript: TurnTranscript[],
  toolsUsed: Set<string>,
  telemetry?: { attempts: number; completed: number },
): Promise<{ status: number; body: ChatResBody }> {
  transcript.push({ role: "USER", text: message, tools: [] });
  const res = await fetch(`${BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      conversationId,
      message,
      clientMessageId: `conv-${crypto.randomUUID().slice(0, 12)}`,
    }),
  });
  const body = (await res.json()) as ChatResBody;
  if (telemetry) {
    telemetry.attempts += body.usage?.modelAttempts ?? 0;
    telemetry.completed += body.usage?.modelCompleted ?? 0;
  }
  const tools = (body.trace ?? []).map((t) => t.tool);
  for (const t of tools) toolsUsed.add(t);
  transcript.push({
    role: "ASSISTANT",
    text: (body.assistantMessage ?? "").slice(0, 420),
    tools,
    state: body.state,
  });
  return { status: res.status, body };
}

async function sendUiAction(
  token: string,
  payload: Record<string, unknown>,
  label: string,
  transcript: TurnTranscript[],
  toolsUsed: Set<string>,
): Promise<{ status: number; body: ChatResBody }> {
  transcript.push({ role: "USER", text: `[UI Action] ${label}`, tools: [] });
  const res = await fetch(`${BASE_URL}/api/chat/action`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as ChatResBody;
  const tools = (body.trace ?? []).map((t) => t.tool);
  for (const t of tools) toolsUsed.add(t);
  transcript.push({
    role: "ASSISTANT",
    text: (body.assistantMessage ?? "").slice(0, 420),
    tools,
    state: body.state,
  });
  return { status: res.status, body };
}

async function getDbCartAndOrders(db: PrismaClient, userId: string) {
  const [cart, orders] = await Promise.all([
    db.cart.findUnique({ where: { userId }, include: { items: true } }),
    db.order.findMany({ where: { userId }, include: { items: true } }),
  ]);
  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  return { cart, itemCount, orders };
}

async function main() {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl) throw new Error("TEST_DATABASE_URL required.");
  assertDistinctTestDatabaseUrl(testDbUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);

  const adapter = new PrismaNeon({ connectionString: testDbUrl });
  const db = new PrismaClient({ adapter, log: ["error"] });
  const cat = loadCatalogueReference();
  const dishes = [...cat.dishesById.values()];
  const rests = cat.restaurantsById;

  const cheapVegB = findDish(dishes, rests, (d, r) => r.is_open && r.city === "Bengaluru" && d.veg_type === "veg" && d.allergens.length === 0 && d.price >= 200 && d.price <= 280);
  const hvDishB = findDish(dishes, rests, (d, r) => r.is_open && r.city === "Bengaluru" && d.veg_type === "veg" && d.allergens.length === 0 && d.price >= 260 && d.price <= 340);
  const hvQty = Math.floor(2000 / hvDishB.dish.price) + 1;
  const peanutDishB = findDish(dishes, rests, (d, r) => r.is_open && r.city === "Bengaluru" && d.veg_type === "veg" && d.allergens.includes("peanut"));

  // Same restaurant pair where one dish is less spicy than the other (for M3 replace!)
  const spicyDish = findDish(dishes, rests, (d, r) => r.is_open && r.city === "Bengaluru" && d.veg_type === "veg" && d.allergens.length === 0 && d.spice_level >= 3);
  const milderAlt = findDish(dishes, rests, (d, r) => d.restaurant_id === spicyDish.dish.restaurant_id && r.is_open && d.veg_type === "veg" && d.allergens.length === 0 && d.id !== spicyDish.dish.id && d.spice_level < spicyDish.dish.spice_level);

  const createdUsers: string[] = [];
  const results: ConvScenarioResult[] = [];
  let totalOrdersPlaced = 0;

  async function runCase(
    id: string,
    title: string,
    mode: ConvScenarioResult["mode"],
    fn: (
      transcript: TurnTranscript[],
      toolsUsed: Set<string>,
      telemetry: { attempts: number; completed: number },
    ) => Promise<{ ok: boolean; orders: number; detail: string }>,
  ) {
    const t0 = Date.now();
    const transcript: TurnTranscript[] = [];
    const toolsUsed = new Set<string>();
    const telemetry = { attempts: 0, completed: 0 };
    try {
      const out = await fn(transcript, toolsUsed, telemetry);
      totalOrdersPlaced += out.orders;
      results.push({
        id,
        title,
        mode,
        actualGeminiAttempts: telemetry.attempts,
        actualGeminiCompleted: telemetry.completed,
        actualInvokedLiveGemini: telemetry.attempts > 0,
        status: out.ok ? "PASS" : "FAIL",
        durationMs: Date.now() - t0,
        dbOrdersCreated: out.orders,
        mcpToolsUsed: [...toolsUsed],
        detail: out.detail,
        transcript,
      });
      console.log(`[${out.ok ? "PASS" : "FAIL"}] ${id} (${mode}, gemini=${telemetry.attempts}/${telemetry.completed}) ${title} — orders=${out.orders} tools=[${[...toolsUsed].join(",")}] ${Date.now() - t0}ms`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const is429 = /429|rate.?limit/i.test(msg);
      results.push({
        id,
        title,
        mode,
        actualGeminiAttempts: telemetry.attempts,
        actualGeminiCompleted: telemetry.completed,
        actualInvokedLiveGemini: telemetry.attempts > 0,
        status: is429 ? "INCOMPLETE" : "FAIL",
        durationMs: Date.now() - t0,
        dbOrdersCreated: 0,
        mcpToolsUsed: [...toolsUsed],
        detail: msg,
        transcript,
      });
      console.log(`[${is429 ? "INCOMPLETE" : "FAIL"}] ${id} ${title} — ${msg}`);
    }
  }

  try {
    // M1: Search -> select -> add -> preview -> confirm -> 1 DB order (live Gemini)
    await runCase("M1", "Search -> add -> preview -> confirm -> 1 order", "live_gemini", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M1");
      await sendChat(token, cid, "Find spicy veg food under 300 in Bengaluru", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "add the first one", tr, tu, tel);
      await sleep(3100);
      const prev = await sendChat(token, cid, "preview my order", tr, tu, tel);
      if (prev.status === 429) throw new Error("429 rate limited");
      await sleep(3100);
      await sendChat(token, cid, "yes, confirm my order", tr, tu, tel);
      const snap = await getDbCartAndOrders(db, userId);
      return {
        ok: snap.orders.length === 1 && snap.itemCount === 0 && tu.has("search_restaurants") && tu.has("add_to_cart") && tu.has("preview_order") && tu.has("place_order"),
        orders: snap.orders.length,
        detail: `dbOrders=${snap.orders.length}, remainingCart=${snap.itemCount}`,
      };
    });

    // M2: Search -> add first -> make it two -> verify qty=2 -> preview -> confirm (live Gemini)
    await runCase("M2", "Search -> add -> make it two -> preview -> confirm", "live_gemini", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 }, createdUsers);
      const cid = await createConversation(token, "Conv M2");
      await sendChat(token, cid, "spicy veg under 300", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "add the first one", tr, tu, tel);
      await sleep(3100);
      // Increase qty beyond earlier ₹300 search bound -> triggers AWAITING_BUDGET_APPROVAL,
      // user explicitly approves temporary budget, then previews & confirms separately.
      await sendChat(token, cid, "make it two", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "yes", tr, tu, tel);
      const mid = await getDbCartAndOrders(db, userId);
      await sleep(3100);
      await sendChat(token, cid, "preview my order", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "yes, confirm my order", tr, tu, tel);
      const fin = await getDbCartAndOrders(db, userId);
      return {
        ok: mid.itemCount === 2 && fin.orders.length === 1 && (fin.orders[0]?.items.reduce((s, i) => s + i.quantity, 0) ?? 0) === 2,
        orders: fin.orders.length,
        detail: `midQty=${mid.itemCount}, dbOrders=${fin.orders.length}`,
      };
    });

    // M3: Add -> replace with less spicy option -> verify replacement -> preview (deterministic_chat_action)
    await runCase("M3", "Add -> replace with less spicy dish -> verify -> preview", "deterministic_chat_action", async (tr, tu) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M3");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: spicyDish.dish.id, quantity: 1 }, `Add ${spicyDish.dish.name}`, tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "update_cart_item", dishId: spicyDish.dish.id, quantity: 0 }, `Remove ${spicyDish.dish.name}`, tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: milderAlt.dish.id, quantity: 1 }, `Add milder ${milderAlt.dish.name}`, tr, tu);
      const mid = await getDbCartAndOrders(db, userId);
      const prev = await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const hasOnlyMilder = mid.cart?.items.length === 1 && mid.cart.items[0]?.dishId === milderAlt.dish.id;
      return {
        ok: Boolean(hasOnlyMilder && prev.body.pendingAction?.actionType === "ORDER_CONFIRMATION" && mid.orders.length === 0),
        orders: 0,
        detail: `replacedToMilder=${hasOnlyMilder}, pending=${prev.body.pendingAction?.actionType}`,
      };
    });

    // M4: Add -> preview -> decline -> strictly verify pending invalidated, exited state, cart preserved, later 'yes' cannot place!
    await runCase("M4", "Add -> preview -> 'No, cancel that order preview.' -> invalidated & later 'yes' blocked", "deterministic_chat_action", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M4");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, `Add ${cheapVegB.dish.name}`, tr, tu);
      const prev = await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const hadPreview = prev.body.pendingAction?.actionType === "ORDER_CONFIRMATION";
      const dec = await sendChat(token, cid, "No, cancel that order preview.", tr, tu, tel);
      const exitedApproval = dec.body.state !== "AWAITING_ORDER_CONFIRMATION" && dec.body.pendingAction === null;
      const confRows = await db.orderConfirmation.findMany({ where: { userId }, select: { stage: true } });
      const confInvalidated = confRows.length > 0 && confRows.every((r) => r.stage !== "PREVIEWED");
      // Later standalone "yes" must NOT place the previously declined order!
      await sendChat(token, cid, "yes", tr, tu, tel);
      const snap = await getDbCartAndOrders(db, userId);
      return {
        ok: hadPreview && exitedApproval && confInvalidated && snap.itemCount === 1 && snap.orders.length === 0,
        orders: snap.orders.length,
        detail: `hadPreview=${hadPreview}, exited=${exitedApproval}, confInvalidated=${confInvalidated}, cartQty=${snap.itemCount}, dbOrders=${snap.orders.length}`,
      };
    });

    // M5: Add peanut dish -> preview -> PATCH peanut allergy (verify HTTP 200 + DB!) -> confirm -> stale rejected, 0 orders
    await runCase("M5", "Add -> preview -> persisted peanut allergy -> stale confirm rejected", "deterministic_chat_action", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M5");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: peanutDishB.dish.id, quantity: 1 }, `Add ${peanutDishB.dish.name}`, tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const patchRes = await fetch(`${BASE_URL}/api/profile`, {
        method: "PATCH",
        headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ allergens: ["peanut"] }),
      });
      const updatedUser = await db.user.findUnique({ where: { id: userId }, select: { allergens: true } });
      const persisted = patchRes.status === 200 && Boolean(updatedUser?.allergens.includes("peanut"));
      await sendChat(token, cid, "yes, confirm order", tr, tu, tel);
      const snap = await getDbCartAndOrders(db, userId);
      return {
        ok: persisted && snap.orders.length === 0,
        orders: snap.orders.length,
        detail: `patchStatus=${patchRes.status}, dbAllergyPersisted=${persisted}, dbOrders=${snap.orders.length}`,
      };
    });

    // M5b: Natural-language allergy change via chat during active preview -> invalidates preview, 0 orders
    await runCase("M5b", "Add -> preview -> chat 'Actually I am allergic to peanuts.' -> invalidated & 0 orders", "deterministic_chat_action", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M5b");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: peanutDishB.dish.id, quantity: 1 }, `Add ${peanutDishB.dish.name}`, tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const mid = await sendChat(token, cid, "Actually I am allergic to peanuts.", tr, tu, tel);
      await sendChat(token, cid, "yes", tr, tu, tel);
      const snap = await getDbCartAndOrders(db, userId);
      return {
        ok: mid.body.state !== "AWAITING_ORDER_CONFIRMATION" && snap.orders.length === 0,
        orders: snap.orders.length,
        detail: `midState=${mid.body.state}, dbOrders=${snap.orders.length}`,
      };
    });

    // M6: Add -> exceed budget -> approve temporary budget -> preview -> separate order confirmation -> 1 order (live Gemini)
    await runCase("M6", "Exceed budget -> approve temp budget -> preview -> confirm -> 1 order", "live_gemini", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: cheapVegB.dish.price + 20 }, createdUsers);
      const cid = await createConversation(token, "Conv M6");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, `Add 1x ${cheapVegB.dish.name}`, tr, tu);
      const exceed = await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, "Add 2nd (exceeds budget)", tr, tu);
      const budgetActionId = exceed.body.pendingAction?.id ?? "";
      await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: budgetActionId, decision: "APPROVE" }, "Approve temporary budget increase", tr, tu);
      const mid = await getDbCartAndOrders(db, userId);
      await sendChat(token, cid, "preview my order", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "yes, confirm my order", tr, tu, tel);
      const fin = await getDbCartAndOrders(db, userId);
      const userRow = await db.user.findUnique({ where: { id: userId }, select: { defaultBudgetInr: true } });
      return {
        ok: Boolean(budgetActionId) && mid.itemCount === 2 && fin.orders.length === 1 && userRow?.defaultBudgetInr === cheapVegB.dish.price + 20,
        orders: fin.orders.length,
        detail: `budgetAction=${Boolean(budgetActionId)}, dbOrders=${fin.orders.length}, permBudgetUnchanged=${userRow?.defaultBudgetInr === cheapVegB.dish.price + 20}`,
      };
    });

    // M7: Add -> exceed budget -> reject increase -> original cart preserved (deterministic_chat_action)
    await runCase("M7", "Exceed budget -> reject increase -> cart preserved", "deterministic_chat_action", async (tr, tu) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: cheapVegB.dish.price + 20 }, createdUsers);
      const cid = await createConversation(token, "Conv M7");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, `Add 1x ${cheapVegB.dish.name}`, tr, tu);
      const exceed = await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, "Add 2nd (exceeds budget)", tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: exceed.body.pendingAction?.id ?? "", decision: "DECLINE" }, "Decline budget increase", tr, tu);
      const snap = await getDbCartAndOrders(db, userId);
      return { ok: snap.itemCount === 1 && snap.orders.length === 0, orders: 0, detail: `preservedQty=${snap.itemCount}, dbOrders=${snap.orders.length}` };
    });

    // M8: High-value >₹2,000 -> first approval (0 orders) -> second approval (1 order) (live Gemini)
    await runCase("M8", "High-value >₹2,000 -> first approval -> second approval -> 1 order", "live_gemini", async (tr, tu) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M8");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: hvDishB.dish.id, quantity: hvQty }, `Add ${hvQty}x ${hvDishB.dish.name} (>₹2,000)`, tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review high-value order", tr, tu);
      await sendChat(token, cid, "yes, proceed", tr, tu);
      const mid = await getDbCartAndOrders(db, userId);
      await sleep(3100);
      await sendChat(token, cid, "yes, I confirm the high-value order", tr, tu);
      const fin = await getDbCartAndOrders(db, userId);
      return {
        ok: mid.orders.length === 0 && fin.orders.length === 1 && (fin.orders[0]?.totalInr ?? 0) > 2000,
        orders: fin.orders.length,
        detail: `midOrders=${mid.orders.length}, finalOrders=${fin.orders.length}, total=${fin.orders[0]?.totalInr}`,
      };
    });

    // M9: High-value >₹2,000 -> reject second approval -> 0 orders (deterministic_chat_action)
    await runCase("M9", "High-value >₹2,000 -> reject second approval -> 0 orders", "deterministic_chat_action", async (tr, tu) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M9");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: hvDishB.dish.id, quantity: hvQty }, `Add ${hvQty}x ${hvDishB.dish.name}`, tr, tu);
      const p1 = await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const p2 = await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: p1.body.pendingAction?.id ?? "", decision: "APPROVE" }, "First approval", tr, tu);
      await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: p2.body.pendingAction?.id ?? "", decision: "DECLINE" }, "Decline second HV approval", tr, tu);
      const snap = await getDbCartAndOrders(db, userId);
      return { ok: p2.body.pendingAction?.actionType === "HIGH_VALUE_CONFIRMATION" && snap.orders.length === 0, orders: 0, detail: `hvStage=${p2.body.pendingAction?.actionType}, dbOrders=${snap.orders.length}` };
    });

    // M10: Confirm order -> track full lifecycle progression (deterministic_chat_action)
    await runCase("M10", "Confirm order -> verify PLACED -> DELIVERED lifecycle progression", "deterministic_chat_action", async (tr, tu) => {
      const { token } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M10");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, `Add ${cheapVegB.dish.name}`, tr, tu);
      const prev = await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const conf = await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: prev.body.pendingAction?.id ?? "", decision: "APPROVE" }, "Confirm order", tr, tu);
      const orderId = conf.body.structured?.order_id ?? "";
      const seen: string[] = [];
      for (const ageSec of [5, 45, 120, 210, 320]) {
        await db.order.update({ where: { id: orderId }, data: { placedAt: new Date(Date.now() - ageSec * 1000) } });
        const track = (await (await fetch(`${BASE_URL}/api/orders/${orderId}/track`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { status?: string; tracking?: { status?: string } };
        seen.push(track.tracking?.status ?? track.status ?? "UNKNOWN");
      }
      const expected = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
      return {
        ok: JSON.stringify(seen) === JSON.stringify(expected),
        orders: orderId ? 1 : 0,
        detail: `stages=${seen.join("->")}`,
      };
    });

    // M11: Confirm order -> cancel via UI action (/mcp cancel_order) -> verify persisted CANCELLED & friendly refund copy
    await runCase("M11", "Confirm order -> cancel via /mcp -> persisted CANCELLED + friendly refund", "deterministic_chat_action", async (tr, tu) => {
      const { token } = await createEvalUser({ diet: "veg", allergens: [], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M11");
      await sendUiAction(token, { conversationId: cid, action: "add_dish", dishId: cheapVegB.dish.id, quantity: 1 }, `Add ${cheapVegB.dish.name}`, tr, tu);
      const prev = await sendUiAction(token, { conversationId: cid, action: "review_order" }, "Review order", tr, tu);
      const conf = await sendUiAction(token, { conversationId: cid, action: "respond_approval", pendingActionId: prev.body.pendingAction?.id ?? "", decision: "APPROVE" }, "Confirm order", tr, tu);
      const orderId = conf.body.structured?.order_id ?? "";
      const cancelRes = await sendUiAction(token, { conversationId: cid, action: "cancel_order", orderId, reason: "Changed mind" }, "Cancel order", tr, tu);
      const row = await db.order.findUnique({ where: { id: orderId }, select: { status: true } });
      const friendly = !cancelRes.body.assistantMessage.includes("SIMULATED_FULL_REFUND");
      return {
        ok: row?.status === "CANCELLED" && friendly && tu.has("cancel_order"),
        orders: orderId ? 1 : 0,
        detail: `dbStatus=${row?.status}, friendlyRefund=${friendly}`,
      };
    });

    // M12: Hinglish multi-turn search -> add -> preview -> confirm (live Gemini)
    await runCase("M12", "Hinglish multi-turn search -> add -> preview -> confirm", "live_gemini", async (tr, tu, tel) => {
      const { token, userId } = await createEvalUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M12");
      await sendChat(token, cid, "Bhai spicy veg kuch dikhao under 300", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "pehle wala add karo", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "order preview dikhao", tr, tu, tel);
      await sleep(3100);
      await sendChat(token, cid, "haan confirm kardo", tr, tu, tel);
      const snap = await getDbCartAndOrders(db, userId);
      return { ok: snap.orders.length === 1, orders: snap.orders.length, detail: `dbOrders=${snap.orders.length}` };
    });

    // M13: Strict regression — verify non-empty eligible egg-free rice/fried-rice matches against raw catalogue!
    await runCase("M13", "Regression: egg fried rice + egg allergy verifies real catalogue dishes & excludes snacks", "live_gemini", async (tr, tu, tel) => {
      const { token } = await createEvalUser({ diet: "nonveg", allergens: ["egg"], city: "Bengaluru" }, createdUsers);
      const cid = await createConversation(token, "Conv M13");
      const res = await sendChat(token, cid, "egg fried rice please", tr, tu, tel);
      await sleep(3100);
      const items = res.body.structured?.items ?? [];
      const bad = items.filter((it) => {
        const raw = cat.dishesById.get(it.dish_id);
        const rest = raw ? cat.restaurantsById.get(raw.restaurant_id) : undefined;
        return (
          !raw ||
          !rest ||
          !rest.is_open ||
          rest.city !== "Bengaluru" ||
          raw.allergens.includes("egg") ||
          !/rice/i.test(raw.name) ||
          /chikki|bhel puri|pav bhaji|kadai paneer/i.test(raw.name)
        );
      });
      return {
        ok: items.length > 0 && bad.length === 0,
        orders: 0,
        detail: `returned=${items.length}, invalidOrUnrelated=${bad.length}`,
      };
    });

    // M14: Regression — cuisine-level allergen explanation (#17/#24/#31/#38)
    await runCase("M14", "Regression: Chinese + soy allergy never says 'Chinese contains listed soy allergen'", "live_gemini", async (tr, tu, tel) => {
      const { token } = await createEvalUser({ diet: "veg", allergens: ["soy"], city: "Pune" }, createdUsers);
      const cid = await createConversation(token, "Conv M14");
      const res = await sendChat(token, cid, "chinese food, I am allergic to soy", tr, tu, tel);
      const bad = /chinese (?:dishes )?contains?/i.test(res.body.assistantMessage);
      return { ok: !bad && /couldn't find any eligible|no .*chinese/i.test(res.body.assistantMessage), orders: 0, detail: `generalizedClaim=${bad}` };
    });
  } finally {
    await db.order.deleteMany({ where: { userId: { in: createdUsers } } });
    await db.orderConfirmation.deleteMany({ where: { userId: { in: createdUsers } } });
    await db.user.deleteMany({ where: { id: { in: createdUsers }, isEvalUser: true, userType: "EVAL" } });
    await db.$disconnect().catch(() => {});
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const incomplete = results.filter((r) => r.status === "INCOMPLETE").length;
  const liveGeminiCount = results.filter((r) => r.mode === "live_gemini").length;
  const totalGeminiAttempts = results.reduce((s, r) => s + r.actualGeminiAttempts, 0);
  const totalGeminiCompleted = results.reduce((s, r) => s + r.actualGeminiCompleted, 0);
  const actualLiveGeminiScenarios = results.filter((r) => r.actualInvokedLiveGemini).length;
  const uniqueTools = [...new Set(results.flatMap((r) => r.mcpToolsUsed))].sort();

  const summary = {
    runId: `conversations_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`,
    totalScenarios: results.length,
    passed,
    failed,
    incomplete,
    plannedLiveGeminiScenarios: liveGeminiCount,
    actualLiveGeminiScenarios,
    totalGeminiAttempts,
    totalGeminiCompleted,
    deterministicScenarios: results.length - actualLiveGeminiScenarios,
    totalDbOrdersVerified: totalOrdersPlaced,
    mcpToolsExercised: uniqueTools,
  };

  const outDir = path.resolve(process.cwd(), "evals", "results", summary.runId);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "conversations-results.json"), JSON.stringify({ summary, results }, null, 2), "utf8");

  console.log("\n=== Multi-Turn Conversational Evaluation Summary ===");
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Saved: ${path.join(outDir, "conversations-results.json")}`);
  if (failed > 0 || incomplete > 0) process.exit(1);
}

main().catch((err) => {
  console.error("CONV_EVAL_ERROR:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
