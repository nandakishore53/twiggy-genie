import type { AuthenticatedUser } from "@/lib/auth/types";
import type {
  AgentStateValue,
  ConversationMemory,
} from "@/lib/agent/conversation-types";
import { buildBoundedHistoryForModel } from "@/lib/agent/memory";

export interface MinimalModelContext {
  userProfile: {
    city: string;
    diet: string;
    allergens: string[];
    defaultBudgetInr: number | null;
  };
  state: AgentStateValue;
  recentRecommendations: Array<{
    index: number;
    dishId: string;
    dishName: string;
    restaurantId: string;
    priceInr: number;
    etaMinutes: number;
    spiceLevel: number;
  }>;
  lastSelectedDishName?: string;
  activeOrderNumber?: string;
  recentMessages: Array<{ role: "USER" | "ASSISTANT"; content: string }>;
}

/**
 * Privacy-minimizing context builder for Gemini.
 * Strictly omits: passwords, JWTs, MCP tokens, confirmation IDs, approval tokens,
 * API keys, exact street addresses, lat/lng coordinates, and raw DB records.
 */
export function buildMinimalModelContext(params: {
  user: AuthenticatedUser;
  state: AgentStateValue;
  memory: ConversationMemory;
  recentMessages?: ReadonlyArray<{ role: string; content: string }>;
}): MinimalModelContext {
  const safeMessages = (params.recentMessages ?? [])
    .filter((m) => m.role === "USER" || m.role === "ASSISTANT")
    .map((m) => ({
      role: m.role as "USER" | "ASSISTANT",
      content: m.content.slice(0, 400),
    }));

  return {
    userProfile: {
      city: params.user.city ?? "Bengaluru",
      diet: params.user.diet,
      allergens: params.user.allergens,
      defaultBudgetInr: params.user.defaultBudgetInr,
    },
    state: params.state,
    recentRecommendations: (params.memory.lastRecommendations ?? [])
      .slice(0, 5)
      .map((r) => ({
        index: r.index,
        dishId: r.dishId,
        dishName: r.dishName,
        restaurantId: r.restaurantId,
        priceInr: r.priceInr,
        etaMinutes: r.etaMinutes,
        spiceLevel: r.spiceLevel,
      })),
    lastSelectedDishName: params.memory.lastSelectedDishName,
    activeOrderNumber: params.memory.activeOrderNumber,
    recentMessages: buildBoundedHistoryForModel(safeMessages, 8),
  };
}
