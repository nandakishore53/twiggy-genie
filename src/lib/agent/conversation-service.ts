import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import { getDb } from "@/lib/db/client";
import { assertValidStateTransition } from "@/lib/agent/state-machine";
import { sanitizeTraceText, stripSensitiveKeys } from "@/lib/agent/trace-sanitizer";
import type {
  AgentStateValue,
  ConversationConstraints,
  ConversationMemory,
  SafeToolTraceItem,
} from "@/lib/agent/conversation-types";

export const SAFE_CONVERSATION_SELECT = {
  id: true,
  title: true,
  state: true,
  activeConstraints: true,
  memory: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  role: true,
  content: true,
  clientMessageId: true,
  toolCalls: true,
  createdAt: true,
} as const;

export async function createConversation(userId: string, title?: string) {
  const db = getDb();
  return db.conversation.create({
    data: {
      userId,
      title: title?.trim() || "New order chat",
      state: "IDLE",
    },
    select: SAFE_CONVERSATION_SELECT,
  });
}

export async function listConversations(
  userId: string,
  params: { page: number; limit: number; includeArchived?: boolean },
) {
  const db = getDb();
  const where: Prisma.ConversationWhereInput = {
    userId,
    ...(params.includeArchived ? {} : { archivedAt: null }),
  };

  const [total, items] = await Promise.all([
    db.conversation.count({ where }),
    db.conversation.findMany({
      where,
      select: SAFE_CONVERSATION_SELECT,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    }),
  ]);

  return {
    conversations: items,
    pagination: {
      page: params.page,
      limit: params.limit,
      total_items: total,
      total_pages: Math.ceil(total / params.limit),
      has_next: params.page * params.limit < total,
      has_prev: params.page > 1,
    },
  };
}

export async function getConversationForUser(
  userId: string,
  conversationId: string,
) {
  const db = getDb();
  const conv = await db.conversation.findFirst({
    where: { id: conversationId, userId },
    select: {
      ...SAFE_CONVERSATION_SELECT,
      pendingActions: {
        where: { status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          actionType: true,
          status: true,
          summary: true,
          expiresAt: true,
          cartId: true,
          cartVersion: true,
          originatingMessageId: true,
          proposedOperation: true,
        },
      },
    },
  });

  if (!conv) {
    throw new AppError("CONVERSATION_NOT_FOUND", "Conversation not found.", 404);
  }
  return conv;
}

export async function updateConversation(
  userId: string,
  conversationId: string,
  data: { title?: string; archived?: boolean },
) {
  const db = getDb();
  const existing = await db.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError("CONVERSATION_NOT_FOUND", "Conversation not found.", 404);
  }

  return db.conversation.update({
    where: { id: existing.id },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.archived !== undefined
        ? { archivedAt: data.archived ? new Date() : null }
        : {}),
    },
    select: SAFE_CONVERSATION_SELECT,
  });
}

export async function deleteConversation(
  userId: string,
  conversationId: string,
): Promise<{ deletedId: string }> {
  const db = getDb();
  const deleted = await db.conversation.deleteMany({
    where: { id: conversationId, userId },
  });
  if (deleted.count !== 1) {
    throw new AppError("CONVERSATION_NOT_FOUND", "Conversation not found.", 404);
  }
  return { deletedId: conversationId };
}

export async function listConversationMessages(
  userId: string,
  conversationId: string,
  params: { page: number; limit: number },
) {
  const db = getDb();
  const owned = await db.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  if (!owned) {
    throw new AppError("CONVERSATION_NOT_FOUND", "Conversation not found.", 404);
  }

  const where = { conversationId: owned.id };
  const [total, messages] = await Promise.all([
    db.message.count({ where }),
    db.message.findMany({
      where,
      select: SAFE_MESSAGE_SELECT,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    }),
  ]);

  return {
    messages,
    pagination: {
      page: params.page,
      limit: params.limit,
      total_items: total,
      total_pages: Math.ceil(total / params.limit),
      has_next: params.page * params.limit < total,
      has_prev: params.page > 1,
    },
  };
}

/**
 * Appends a genuine authenticated USER message. Enforces unique `(conversationId, clientMessageId)`
 * to reject duplicate HTTP submissions, double clicks, and replayed turns.
 */
export async function appendUserMessage(
  userId: string,
  conversationId: string,
  content: string,
  clientMessageId?: string,
): Promise<{
  duplicate: boolean;
  message: {
    id: string;
    conversationId: string;
    role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
    content: string;
    clientMessageId: string | null;
    createdAt: Date;
  };
}> {
  const db = getDb();
  const owned = await db.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  if (!owned) {
    throw new AppError("CONVERSATION_NOT_FOUND", "Conversation not found.", 404);
  }

  if (clientMessageId) {
    const existing = await db.message.findUnique({
      where: {
        conversationId_clientMessageId: {
          conversationId: owned.id,
          clientMessageId,
        },
      },
      select: SAFE_MESSAGE_SELECT,
    });
    if (existing) {
      return { duplicate: true, message: existing };
    }
  }

  try {
    const created = await db.message.create({
      data: {
        conversationId: owned.id,
        role: "USER",
        content,
        clientMessageId: clientMessageId ?? null,
      },
      select: SAFE_MESSAGE_SELECT,
    });
    await db.conversation.update({
      where: { id: owned.id },
      data: { updatedAt: new Date() },
    });
    return { duplicate: false, message: created };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002" &&
      clientMessageId
    ) {
      const existing = await db.message.findUnique({
        where: {
          conversationId_clientMessageId: {
            conversationId: owned.id,
            clientMessageId,
          },
        },
        select: SAFE_MESSAGE_SELECT,
      });
      if (existing) {
        return { duplicate: true, message: existing };
      }
    }
    throw err;
  }
}

/**
 * Trusted server-only helper for persisting ASSISTANT messages with sanitized traces
 * and optional safe structured UI payloads (recommendations, order previews, approvals,
 * order confirmation/tracking cards) so rich chat cards survive page refresh.
 * Never exposed to browser role selection.
 */
export async function appendAssistantMessage(
  conversationId: string,
  content: string,
  trace?: SafeToolTraceItem[],
  structured?: unknown,
) {
  const db = getDb();
  let toolCallsPayload: Prisma.InputJsonValue | undefined;
  if (trace !== undefined || structured !== undefined) {
    const safeTrace = trace ? stripSensitiveKeys(trace) : [];
    toolCallsPayload = (
      structured !== undefined
        ? {
            trace: safeTrace,
            structured: stripSensitiveKeys(structured),
          }
        : safeTrace
    ) as Prisma.InputJsonValue;
  }

  return db.message.create({
    data: {
      conversationId,
      role: "ASSISTANT",
      content: sanitizeTraceText(content).length > 0 ? content : "",
      ...(toolCallsPayload !== undefined ? { toolCalls: toolCallsPayload } : {}),
    },
    select: SAFE_MESSAGE_SELECT,
  });
}

export async function updateConversationStateAndMemory(params: {
  conversationId: string;
  currentState: AgentStateValue;
  nextState: AgentStateValue;
  memory?: ConversationMemory;
  activeConstraints?: ConversationConstraints;
}) {
  assertValidStateTransition(params.currentState, params.nextState);
  const db = getDb();
  return db.conversation.update({
    where: { id: params.conversationId },
    data: {
      state: params.nextState,
      ...(params.memory !== undefined
        ? { memory: params.memory as unknown as Prisma.InputJsonValue }
        : {}),
      ...(params.activeConstraints !== undefined
        ? {
            activeConstraints:
              params.activeConstraints as unknown as Prisma.InputJsonValue,
          }
        : {}),
    },
    select: SAFE_CONVERSATION_SELECT,
  });
}
