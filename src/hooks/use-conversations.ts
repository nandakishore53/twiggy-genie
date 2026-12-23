"use client";

import * as React from "react";

export interface ConversationSummary {
  id: string;
  title: string;
  state: string;
  updatedAt: string;
  createdAt: string;
}

export type DateGroupLabel = "Today" | "Yesterday" | "Previous 7 days" | "Older";

export function groupConversationsByDate(
  conversations: readonly ConversationSummary[],
): Array<{ label: DateGroupLabel; items: ConversationSummary[] }> {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startPrev7 = startToday - 7 * 86_400_000;

  const buckets: Record<DateGroupLabel, ConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };

  for (const c of conversations) {
    const t = new Date(c.updatedAt).getTime();
    if (t >= startToday) buckets.Today.push(c);
    else if (t >= startYesterday) buckets.Yesterday.push(c);
    else if (t >= startPrev7) buckets["Previous 7 days"].push(c);
    else buckets.Older.push(c);
  }

  return (["Today", "Yesterday", "Previous 7 days", "Older"] as const)
    .map((label) => ({ label, items: buckets[label] }))
    .filter((g) => g.items.length > 0);
}

export function useConversations(initialConversations: ConversationSummary[] = []) {
  const [conversations, setConversations] =
    React.useState<ConversationSummary[]>(initialConversations);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/conversations?limit=50", {
        cache: "no-store",
      });
      if (res.status === 401) {
        window.location.replace("/login");
        return;
      }
      if (!res.ok) throw new Error("Failed to load conversations.");
      const json = (await res.json()) as {
        conversations?: ConversationSummary[];
      };
      setConversations(json.conversations ?? []);
    } catch {
      setError("Couldn't load conversation history.");
    } finally {
      setLoading(false);
    }
  }, []);

  const createConversation = React.useCallback(async (title?: string) => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(title ? { title } : {}),
    });
    if (res.status === 401) {
      window.location.replace("/login");
      return null;
    }
    if (!res.ok) {
      throw new Error("Could not start a new conversation.");
    }
    const json = (await res.json()) as { conversation: ConversationSummary };
    const created = json.conversation;
    setConversations((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
    return created;
  }, []);

  const renameConversation = React.useCallback(
    async (conversationId: string, title: string) => {
      const clean = title.trim();
      if (!clean) return false;
      const res = await fetch(`/api/conversations/${conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: clean }),
      });
      if (!res.ok) return false;
      const json = (await res.json()) as { conversation: ConversationSummary };
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, ...json.conversation } : c)),
      );
      return true;
    },
    [],
  );

  const deleteConversation = React.useCallback(async (conversationId: string) => {
    const res = await fetch(`/api/conversations/${conversationId}`, {
      method: "DELETE",
    });
    if (!res.ok) return false;
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    return true;
  }, []);

  const bumpConversation = React.useCallback(
    (conversationId: string, state?: string, titleHint?: string) => {
      const nowIso = new Date().toISOString();
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === conversationId);
        if (idx === -1) return prev;
        const current = prev[idx]!;
        const updated: ConversationSummary = {
          ...current,
          updatedAt: nowIso,
          ...(state ? { state } : {}),
          ...(titleHint && current.title === "New order chat"
            ? { title: titleHint.slice(0, 56) }
            : {}),
        };
        return [updated, ...prev.filter((c) => c.id !== conversationId)];
      });
    },
    [],
  );

  return {
    conversations,
    loading,
    error,
    refresh,
    createConversation,
    renameConversation,
    deleteConversation,
    bumpConversation,
  };
}
