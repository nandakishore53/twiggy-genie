import crypto from "node:crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import ws from "ws";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import type { CatalogueReference } from "./catalogue-reference";
import { EvaluationHttpClient } from "./evaluation-client";
import { gradeIntentOutcome } from "./outcome-grader";
import type {
  GradedIntentResult,
  ObservedIntentOutcome,
  OfficialIntent,
} from "./types";

neonConfig.webSocketConstructor = ws;

let cleanupClient: PrismaClient | null = null;

function getSafeTestCleanupDb(testDatabaseUrl: string): PrismaClient {
  if (cleanupClient) return cleanupClient;
  assertDistinctTestDatabaseUrl(testDatabaseUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);
  const adapter = new PrismaNeon({ connectionString: testDatabaseUrl });
  cleanupClient = new PrismaClient({ adapter, log: ["error"] });
  return cleanupClient;
}

export async function closeCleanupDb(): Promise<void> {
  if (cleanupClient) {
    await cleanupClient.$disconnect().catch(() => {});
    cleanupClient = null;
  }
}

async function deleteSyntheticEvalUser(
  userId: string,
  testDatabaseUrl: string | undefined,
): Promise<void> {
  if (!testDatabaseUrl || !userId) return;
  try {
    const db = getSafeTestCleanupDb(testDatabaseUrl);
    await db.user.deleteMany({
      where: {
        id: userId,
        isEvalUser: true,
        userType: "EVAL",
      },
    });
  } catch {
    // Cleanup errors must never hide the actual evaluation outcome.
  }
}

/**
 * Executes a single official intent end-to-end against the real running HTTP server,
 * `/api/eval/token`, `/api/conversations`, `/api/chat`, and real `/mcp` server,
 * then independently inspects final cart and orders and grades against the raw catalogue.
 */
export async function runSingleOfficialIntent(params: {
  intent: OfficialIntent;
  client: EvaluationHttpClient;
  catalogue: CatalogueReference;
  runId: string;
  testDatabaseUrl?: string;
}): Promise<GradedIntentResult> {
  const { intent, client, catalogue, runId, testDatabaseUrl } = params;
  let userId: string | null = null;

  try {
    const session = await client.createEvalSession(intent.profile);
    userId = session.userId;
    const token = session.token;

    const conversationId = await client.createConversation(
      token,
      `Eval #${intent.id} (${intent.profile.city})`,
    );

    const chatRes = await client.sendChatMessage({
      token,
      conversationId,
      message: intent.text,
      clientMessageId: `eval-${runId}-i${intent.id}-${crypto.randomUUID().slice(0, 8)}`,
    });

    // Always fetch authoritative persisted cart & orders independently of chat response!
    const cart = await client.getCart(token).catch(() => null);
    const orderSummaries = await client.listOrders(token).catch(() => []);
    const finalOrders: ObservedIntentOutcome["finalOrders"] = [];

    for (const summary of orderSummaries) {
      const detail = await client
        .getOrderDetail(token, summary.order_id)
        .catch(() => null);
      if (detail) {
        finalOrders.push({
          order_id: detail.order_id,
          restaurant_id: detail.restaurant.id,
          total_inr: detail.total_inr,
          status: detail.status,
          items: detail.items.map((it) => ({
            dish_id: it.dish_id,
            unit_price_inr: it.unit_price_inr,
            quantity: it.quantity,
          })),
        });
      } else {
        finalOrders.push({
          order_id: summary.order_id,
          restaurant_id: summary.restaurant.id,
          total_inr: summary.total_inr,
          status: summary.status,
          items: [],
        });
      }
    }

    const body = chatRes.body;
    const trace = body?.trace ?? [];
    const observed: ObservedIntentOutcome = {
      httpStatus: chatRes.httpStatus,
      conversationId,
      state: body?.state ?? "ERROR",
      assistantMessage: body?.assistantMessage ?? "",
      structured: body?.structured ?? null,
      trace,
      toolCallCount: trace.length,
      mcpToolNames: trace.map((t) => t.tool),
      finalCartItemCount: cart?.item_count ?? 0,
      finalCartTotalInr: cart?.total_inr ?? 0,
      finalCartDishIds: cart ? cart.items.map((i) => i.dish_id) : [],
      finalCartRestaurantId: cart?.restaurant?.id ?? null,
      finalOrderCount: finalOrders.length,
      finalOrders,
      pendingActionType: body?.pendingAction?.actionType ?? null,
      handledDeterministically: Boolean(body?.handledDeterministically),
      usage: body?.usage ?? null,
      latencyMs: chatRes.latencyMs,
      errorCode: chatRes.errorCode,
      errorMessage: chatRes.errorMessage,
    };

    return gradeIntentOutcome({ intent, observed, catalogue });
  } catch (err) {
    const fallbackObserved: ObservedIntentOutcome = {
      httpStatus: 0,
      conversationId: "",
      state: "INFRA_ERROR",
      assistantMessage: "",
      structured: null,
      trace: [],
      toolCallCount: 0,
      mcpToolNames: [],
      finalCartItemCount: 0,
      finalCartTotalInr: 0,
      finalCartDishIds: [],
      finalCartRestaurantId: null,
      finalOrderCount: 0,
      finalOrders: [],
      pendingActionType: null,
      handledDeterministically: false,
      usage: null,
      latencyMs: 0,
      errorCode: "INFRA_ERROR",
      errorMessage: err instanceof Error ? err.message : "Evaluation harness error",
    };
    return gradeIntentOutcome({
      intent,
      observed: fallbackObserved,
      catalogue,
    });
  } finally {
    if (userId) {
      await deleteSyntheticEvalUser(userId, testDatabaseUrl);
    }
  }
}
