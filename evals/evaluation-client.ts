import type { ChatTurnResponse } from "@/lib/agent/llm/chat-orchestrator";
import type { CartDTO } from "@/lib/commerce/cart-types";
import type { OrderDTO, OrderSummaryDTO } from "@/lib/commerce/order-types";
import type { OfficialIntentProfile } from "./types";

export interface EvalHttpClientOptions {
  baseUrl: string;
  requestTimeoutMs?: number;
}

export interface EvalChatCallResult {
  httpStatus: number;
  body: ChatTurnResponse | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number;
}

function decodeJwtSubject(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json) as { sub?: unknown };
    return typeof payload.sub === "string" && payload.sub.length > 0
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number; data: T | null; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const rawText = await res.text();
    let data: T | null = null;
    try {
      data = rawText.trim().length > 0 ? (JSON.parse(rawText) as T) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data, rawText };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Thin HTTP client targeting the real running Twiggy Genie server.
 * Never logs, persists, or returns bearer tokens in evaluation artifacts.
 */
export class EvaluationHttpClient {
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;

  constructor(options: EvalHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.requestTimeoutMs = options.requestTimeoutMs ?? 90_000;
  }

  async createEvalSession(
    profile: OfficialIntentProfile,
  ): Promise<{ token: string; userId: string | null }> {
    const payload: Record<string, unknown> = {
      diet: profile.diet,
      allergens: profile.allergens,
      city: profile.city,
    };
    if (profile.budget !== undefined) {
      payload.budget = profile.budget;
    }

    const res = await fetchJsonWithTimeout<{
      token?: string;
      error?: { code?: string; message?: string };
    }>(
      `${this.baseUrl}/api/eval/token`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
      this.requestTimeoutMs,
    );

    if (res.status !== 200 || !res.data?.token) {
      throw new Error(
        `POST /api/eval/token failed (HTTP ${res.status}): ${res.data?.error?.code ?? "NO_TOKEN"}`,
      );
    }

    return {
      token: res.data.token,
      userId: decodeJwtSubject(res.data.token),
    };
  }

  async createConversation(token: string, title: string): Promise<string> {
    const res = await fetchJsonWithTimeout<{
      conversation?: { id?: string };
      error?: { code?: string; message?: string };
    }>(
      `${this.baseUrl}/api/conversations`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title }),
      },
      this.requestTimeoutMs,
    );

    if (res.status !== 201 || !res.data?.conversation?.id) {
      throw new Error(
        `POST /api/conversations failed (HTTP ${res.status}): ${res.data?.error?.code ?? "NO_CONVERSATION"}`,
      );
    }

    return res.data.conversation.id;
  }

  async sendChatMessage(params: {
    token: string;
    conversationId: string;
    message: string;
    clientMessageId: string;
  }): Promise<EvalChatCallResult> {
    const started = Date.now();
    try {
      const res = await fetchJsonWithTimeout<
        ChatTurnResponse & { error?: { code?: string; message?: string } }
      >(
        `${this.baseUrl}/api/chat`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${params.token}`,
          },
          body: JSON.stringify({
            conversationId: params.conversationId,
            message: params.message,
            clientMessageId: params.clientMessageId,
          }),
        },
        this.requestTimeoutMs,
      );
      const latencyMs = Date.now() - started;

      if (res.status === 200 && res.data && "assistantMessage" in res.data) {
        return {
          httpStatus: 200,
          body: res.data,
          errorCode: null,
          errorMessage: null,
          latencyMs,
        };
      }

      const apiCode =
        res.data?.error?.code ??
        (res.status === 429
          ? "RATE_LIMITED"
          : res.status === 504
            ? "TIMEOUT"
            : null);
      return {
        httpStatus: res.status,
        body: null,
        errorCode: apiCode,
        errorMessage:
          res.data?.error?.message ?? `HTTP ${res.status} response from /api/chat`,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || /abort|timeout/i.test(err.message));
      return {
        httpStatus: isAbort ? 504 : 0,
        body: null,
        errorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
        errorMessage: err instanceof Error ? err.message : "Network error",
        latencyMs,
      };
    }
  }

  async getCart(token: string): Promise<CartDTO | null> {
    const res = await fetchJsonWithTimeout<{ cart?: CartDTO }>(
      `${this.baseUrl}/api/cart`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      },
      this.requestTimeoutMs,
    );
    return res.status === 200 ? (res.data?.cart ?? null) : null;
  }

  async listOrders(token: string): Promise<OrderSummaryDTO[]> {
    const res = await fetchJsonWithTimeout<{ orders?: OrderSummaryDTO[] }>(
      `${this.baseUrl}/api/orders?limit=20`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      },
      this.requestTimeoutMs,
    );
    return res.status === 200 && Array.isArray(res.data?.orders)
      ? res.data.orders
      : [];
  }

  async getOrderDetail(token: string, orderId: string): Promise<OrderDTO | null> {
    const res = await fetchJsonWithTimeout<{ order?: OrderDTO }>(
      `${this.baseUrl}/api/orders/${encodeURIComponent(orderId)}`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      },
      this.requestTimeoutMs,
    );
    return res.status === 200 ? (res.data?.order ?? null) : null;
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetchJsonWithTimeout<unknown>(
        `${this.baseUrl}/api/eval/token`,
        { method: "GET" },
        5_000,
      );
      // 405 Method Not Allowed confirms the route handler is live and responding.
      return res.status > 0 && res.status < 500;
    } catch {
      return false;
    }
  }
}
