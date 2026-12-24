"use client";

import * as React from "react";
import type { SafeToolTraceItem } from "@/lib/agent/conversation-types";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import type { GenieSseEvent } from "@/lib/agent/llm/stream-types";

export interface UiPendingAction {
  id: string;
  actionType: string;
  status: string;
  summary: string;
  expiresAt: string;
}

export interface ChatTimelineMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  createdAt: string;
  clientMessageId?: string;
  trace?: SafeToolTraceItem[];
  structured?: StructuredAssistantPayload;
  streaming?: boolean;
  failed?: boolean;
}

export interface LiveToolStep {
  tool: string;
  status: "running" | "completed" | "failed" | "awaiting_approval";
  summary: string;
  duration_ms?: number;
}

function parsePersistedToolCalls(raw: unknown): {
  trace?: SafeToolTraceItem[];
  structured?: StructuredAssistantPayload;
} {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    return { trace: raw as SafeToolTraceItem[] };
  }
  if (typeof raw === "object") {
    const obj = raw as {
      trace?: SafeToolTraceItem[];
      structured?: StructuredAssistantPayload;
    };
    return {
      trace: Array.isArray(obj.trace) ? obj.trace : undefined,
      structured: obj.structured,
    };
  }
  return {};
}

export function generateClientMessageId(prefix = "msg"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface SendMessageOptions {
  clientMessageId?: string;
  inputMode?: "text" | "voice_hands_free";
}

export interface SendMessageResult {
  ok: boolean;
  assistantMessage?: string;
  structured?: StructuredAssistantPayload;
  turnId?: string;
  state?: string;
  duplicateTurn?: boolean;
}

export function useGenieChat(params: {
  onCartChanged: () => Promise<unknown>;
  onConversationUpdated: (id: string, state?: string, titleHint?: string) => void;
}) {
  const { onCartChanged, onConversationUpdated } = params;

  const [messages, setMessages] = React.useState<ChatTimelineMessage[]>([]);
  const [conversationState, setConversationState] = React.useState<string>("IDLE");
  const [pendingAction, setPendingAction] = React.useState<UiPendingAction | null>(null);
  const [activeTools, setActiveTools] = React.useState<LiveToolStep[]>([]);
  const [loadingHistory, setLoadingHistory] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [actionBusy, setActionBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const resetMessages = React.useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setConversationState("IDLE");
    setPendingAction(null);
    setActiveTools([]);
    setError(null);
  }, []);

  const loadConversation = React.useCallback(async (conversationId: string) => {
    abortRef.current?.abort();
    setLoadingHistory(true);
    setError(null);
    setActiveTools([]);
    try {
      const [convRes, msgRes] = await Promise.all([
        fetch(`/api/conversations/${conversationId}`, { cache: "no-store" }),
        fetch(`/api/conversations/${conversationId}/messages?limit=100`, {
          cache: "no-store",
        }),
      ]);
      if (convRes.status === 401 || msgRes.status === 401) {
        window.location.replace("/login");
        return false;
      }
      if (!convRes.ok || !msgRes.ok) {
        setError("Could not load that conversation.");
        return false;
      }
      const convJson = (await convRes.json()) as {
        conversation: { state: string; pendingAction: UiPendingAction | null };
      };
      const msgJson = (await msgRes.json()) as {
        messages: Array<{
          id: string;
          role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
          content: string;
          clientMessageId?: string | null;
          toolCalls?: unknown;
          createdAt: string;
        }>;
      };

      setConversationState(convJson.conversation.state);
      setPendingAction(convJson.conversation.pendingAction ?? null);
      const restored: ChatTimelineMessage[] = msgJson.messages
        .filter((m) => m.role === "USER" || m.role === "ASSISTANT")
        .map((m) => {
          const parsed =
            m.role === "ASSISTANT" ? parsePersistedToolCalls(m.toolCalls) : {};
          return {
            id: m.id,
            role: m.role as "USER" | "ASSISTANT",
            content: m.content,
            createdAt: m.createdAt,
            clientMessageId: m.clientMessageId ?? undefined,
            trace: parsed.trace,
            structured: parsed.structured,
          };
        });
      setMessages(restored);
      return true;
    } catch {
      setError("Network error while restoring messages.");
      return false;
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const stopGeneration = React.useCallback(() => {
    if (!abortRef.current) return;
    abortRef.current.abort();
    abortRef.current = null;
    setSending(false);
    setActiveTools([]);
    // Reconcile server-authoritative cart state since a mutation may already have landed.
    void onCartChanged();
  }, [onCartChanged]);

  const sendMessage = React.useCallback(
    async (
      conversationId: string,
      text: string,
      existingClientMessageId?: string,
      options?: SendMessageOptions,
    ): Promise<SendMessageResult> => {
      const trimmed = text.trim();
      if (!trimmed || sending) return { ok: false };

      const clientMessageId =
        options?.clientMessageId ??
        existingClientMessageId ??
        generateClientMessageId("chat");
      const userTempId = `u-${clientMessageId}`;
      const assistantTempId = `a-${clientMessageId}`;
      const nowIso = new Date().toISOString();

      setError(null);
      setSending(true);
      setActiveTools([]);

      // Immediately show user message and placeholder streaming assistant turn.
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== userTempId && m.id !== assistantTempId),
        {
          id: userTempId,
          role: "USER",
          content: trimmed,
          createdAt: nowIso,
          clientMessageId,
        },
        {
          id: assistantTempId,
          role: "ASSISTANT",
          content: "",
          createdAt: nowIso,
          streaming: true,
        },
      ]);
      onConversationUpdated(conversationId, undefined, trimmed);

      const controller = new AbortController();
      abortRef.current = controller;

      let completedResult: SendMessageResult = { ok: false };

      try {
        const res = await fetch("/api/chat/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId,
            message: trimmed,
            clientMessageId,
            ...(options?.inputMode ? { inputMode: options.inputMode } : {}),
          }),
          signal: controller.signal,
        });

        if (res.status === 401) {
          window.location.replace("/login");
          return { ok: false };
        }

        if (!res.ok || !res.body) {
          throw new Error("Unable to reach Genie right now.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";

          for (const block of blocks) {
            const dataLine = block
              .split("\n")
              .find((l) => l.startsWith("data: "));
            if (!dataLine) continue;

            let evt: GenieSseEvent;
            try {
              evt = JSON.parse(dataLine.slice(6)) as GenieSseEvent;
            } catch {
              continue;
            }

            if (evt.type === "tool_started") {
              setActiveTools((prev) => [
                ...prev,
                { tool: evt.tool, status: "running", summary: evt.summary },
              ]);
            } else if (evt.type === "tool_completed") {
              setActiveTools((prev) => {
                const idx = prev.findIndex(
                  (t) => t.tool === evt.tool && t.status === "running",
                );
                if (idx === -1) {
                  return [
                    ...prev,
                    {
                      tool: evt.tool,
                      status: "completed",
                      summary: evt.summary,
                      duration_ms: evt.duration_ms,
                    },
                  ];
                }
                const next = [...prev];
                next[idx] = {
                  ...next[idx]!,
                  status: "completed",
                  summary: evt.summary,
                  duration_ms: evt.duration_ms,
                };
                return next;
              });
            } else if (evt.type === "tool_failed") {
              setActiveTools((prev) => {
                const idx = prev.findIndex(
                  (t) => t.tool === evt.tool && t.status === "running",
                );
                const updated: LiveToolStep = {
                  tool: evt.tool,
                  status: "failed",
                  summary: evt.summary,
                  duration_ms: evt.duration_ms,
                };
                if (idx === -1) return [...prev, updated];
                const next = [...prev];
                next[idx] = updated;
                return next;
              });
            } else if (evt.type === "assistant_text_delta") {
              streamedText += evt.delta;
              const snap = streamedText;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTempId
                    ? { ...m, content: snap, streaming: true }
                    : m,
                ),
              );
            } else if (evt.type === "turn_completed") {
              setConversationState(evt.state);
              setPendingAction(evt.pendingAction);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTempId
                    ? {
                        ...m,
                        content: evt.assistantMessage,
                        trace: evt.trace,
                        structured: evt.structured,
                        streaming: false,
                      }
                    : m,
                ),
              );
              completedResult = {
                ok: true,
                assistantMessage: evt.assistantMessage,
                structured: evt.structured,
                turnId: assistantTempId,
                state: evt.state,
                duplicateTurn: evt.duplicateTurn,
              };
              onConversationUpdated(conversationId, evt.state);
              // Always reconcile authoritative cart after tools/orders execute.
              if (
                evt.cartSummary ||
                evt.trace.some(
                  (t) =>
                    t.tool === "add_to_cart" ||
                    t.tool === "place_order" ||
                    t.tool === "view_cart",
                )
              ) {
                await onCartChanged();
              }
            } else if (evt.type === "error") {
              completedResult = {
                ok: false,
                assistantMessage: evt.message,
                turnId: assistantTempId,
              };
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantTempId
                    ? {
                        ...m,
                        content: evt.message,
                        streaming: false,
                        failed: true,
                      }
                    : m,
                ),
              );
            }
          }
        }
        return completedResult;
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantTempId
                ? {
                    ...m,
                    content:
                      m.content ||
                      "Stream stopped. Checking your cart to confirm current state — if you were confirming an order, please check Orders before retrying.",
                    streaming: false,
                  }
                : m,
            ),
          );
          return { ok: false };
        }
        setError(
          "This request was interrupted before finishing. Refreshing your cart and checking status — please verify before retrying.",
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  content:
                    "I couldn't confirm whether that request finished. Please check your cart and Orders before trying again — I won't place a duplicate order automatically.",
                  streaming: false,
                  failed: true,
                }
              : m,
          ),
        );
        await onCartChanged();
        return { ok: false };
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setSending(false);
        setActiveTools([]);
      }
    },
    [onCartChanged, onConversationUpdated, sending],
  );

  const runUiAction = React.useCallback(
    async (
      payload: Record<string, unknown> & { conversationId: string; action: string },
      busyKey: string,
      userBubbleText?: string,
    ) => {
      if (actionBusy) return null;
      const clientMessageId = generateClientMessageId("act");
      setActionBusy(busyKey);
      setError(null);

      try {
        const res = await fetch("/api/chat/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, clientMessageId }),
        });
        if (res.status === 401) {
          window.location.replace("/login");
          return null;
        }
        const json = (await res.json().catch(() => ({}))) as {
          error?: { code?: string; message?: string };
          state?: string;
          assistantMessage?: string;
          structured?: StructuredAssistantPayload;
          trace?: SafeToolTraceItem[];
          pendingAction?: UiPendingAction | null;
        };

        if (!res.ok) {
          const msg =
            json.error?.message ?? "That action could not be completed.";
          setError(msg);
          if (res.status === 409) {
            // Reconcile stale approval / cart state cleanly.
            await Promise.all([
              loadConversation(payload.conversationId),
              onCartChanged(),
            ]);
          }
          return null;
        }

        const nowIso = new Date().toISOString();
        setConversationState(json.state ?? "IDLE");
        setPendingAction(json.pendingAction ?? null);
        setMessages((prev) => [
          ...prev,
          ...(userBubbleText
            ? [
                {
                  id: `u-${clientMessageId}`,
                  role: "USER" as const,
                  content: userBubbleText,
                  createdAt: nowIso,
                  clientMessageId,
                },
              ]
            : []),
          {
            id: `a-${clientMessageId}`,
            role: "ASSISTANT" as const,
            content: json.assistantMessage ?? "",
            createdAt: nowIso,
            trace: json.trace,
            structured: json.structured,
          },
        ]);
        onConversationUpdated(payload.conversationId, json.state);
        await onCartChanged();
        return json;
      } catch {
        setError("Network error while executing that action.");
        await onCartChanged();
        return null;
      } finally {
        setActionBusy(null);
      }
    },
    [actionBusy, loadConversation, onCartChanged, onConversationUpdated],
  );

  return {
    messages,
    conversationState,
    pendingAction,
    activeTools,
    loadingHistory,
    sending,
    actionBusy,
    error,
    setError,
    resetMessages,
    loadConversation,
    sendMessage,
    runUiAction,
    stopGeneration,
  };
}
