"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowDown,
  AudioLines,
  Check,
  Copy,
  MapPin,
  Menu,
  PanelLeftOpen,
  ShoppingBag,
  Volume2,
  VolumeX,
  Wallet,
} from "lucide-react";
import { BrandMark } from "@/components/brand/brand-logo";
import { CartDrawer, CartPanel } from "@/components/cart/cart-panel";
import {
  ApprovalCard,
  OrderConfirmationAndTrackingCard,
  OrderPreviewCard,
} from "@/components/genie/approval-and-order-cards";
import { ChatComposer } from "@/components/genie/chat-composer";
import { RecommendationGrid } from "@/components/genie/food-recommendation-card";
import {
  GenieSidebar,
  MobileSidebarDrawer,
} from "@/components/genie/genie-sidebar";
import { LiveToolProgress, ToolTracePanel } from "@/components/genie/tool-trace";
import { VoiceModeConsentModal } from "@/components/genie/voice-mode-consent-modal";
import { VoiceModePanel } from "@/components/genie/voice-mode-panel";
import { GenieWelcomeState } from "@/components/genie/welcome-state";
import { DietBadge } from "@/components/shared/diet-badge";
import { InlineAlert, Skeleton } from "@/components/shared/feedback";
import {
  useConversations,
  type ConversationSummary,
} from "@/hooks/use-conversations";
import { useGenieChat } from "@/hooks/use-genie-chat";
import { useLiveCart } from "@/hooks/use-live-cart";
import {
  useSpeechRecognition,
  type SpeechLang,
} from "@/hooks/use-speech-recognition";
import { useSpeechSynthesis } from "@/hooks/use-speech-synthesis";
import { useVoiceConversation } from "@/hooks/use-voice-conversation";
import { buildSpokenSummary } from "@/lib/voice/spoken-summary";
import { VOICE_DISCLOSURE_STORAGE_KEY } from "@/lib/voice/voice-session-logic";
import type { UserDietValue } from "@/lib/config/constants";
import type { RecommendationCardDTO } from "@/lib/agent/llm/response-generator";
import { cn } from "@/lib/utils";

export interface GenieWorkspaceUser {
  name: string;
  email: string | null;
  city: string;
  diet: UserDietValue;
  allergens: string[];
  defaultBudgetInr: number | null;
  defaultAddress: {
    label: string;
    street: string;
    city: string;
  } | null;
}

export function GenieWorkspace({
  user,
  initialConversations,
}: {
  user: GenieWorkspaceUser;
  initialConversations: ConversationSummary[];
}) {
  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = React.useState(false);
  const [mobileCartOpen, setMobileCartOpen] = React.useState(false);
  const [activeConversationId, setActiveConversationId] = React.useState<
    string | null
  >(null);
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [loggingOut, setLoggingOut] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [showScrollBtn, setShowScrollBtn] = React.useState(false);
  const [speechLang, setSpeechLang] = React.useState<SpeechLang>("en-IN");
  const [voiceConsentOpen, setVoiceConsentOpen] = React.useState(false);
  const lastAutoSpokenIdRef = React.useRef<string | null>(null);

  const composerRef = React.useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const nearBottomRef = React.useRef(true);

  const convs = useConversations(initialConversations);
  const liveCart = useLiveCart();
  const chat = useGenieChat({
    onCartChanged: liveCart.refresh,
    onConversationUpdated: convs.bumpConversation,
  });

  // Prevent browser bfcache from revealing stale private state after logout.
  React.useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const draftKey = activeConversationId ?? "__new__";
  const currentDraft = drafts[draftKey] ?? "";
  const setCurrentDraft = (val: string) =>
    setDrafts((prev) => ({ ...prev, [draftKey]: val }));

  const tts = useSpeechSynthesis(speechLang);
  const stt = useSpeechRecognition({
    language: speechLang,
    sessionKey: draftKey,
    onBeforeStart: tts.stop, // Mutual exclusion: never record our own playback
    onFinalTranscript: (transcript, targetKey) => {
      // Append recognized text strictly to the session's original draft without
      // discarding typed text or auto-sending.
      setDrafts((prev) => {
        const cur = prev[targetKey] ?? "";
        const next =
          cur.trim().length > 0 ? `${cur.trimEnd()} ${transcript}` : transcript;
        return { ...prev, [targetKey]: next.slice(0, 2000) };
      });
      composerRef.current?.focus();
    },
  });

  const ensureConversation = React.useCallback(async (): Promise<string | null> => {
    if (activeConversationId) return activeConversationId;
    try {
      const created = await convs.createConversation();
      if (!created) return null;
      setActiveConversationId(created.id);
      return created.id;
    } catch {
      chat.setError("Could not create a new conversation. Please try again.");
      return null;
    }
  }, [activeConversationId, chat, convs]);

  const voice = useVoiceConversation({
    language: speechLang,
    conversationKey: draftKey,
    tts,
    onBeforeStart: () => {
      stt.cancel();
      tts.stop();
    },
    onAbortProcessing: chat.stopGeneration,
    onSubmitUtterance: async (transcript, clientMessageId) => {
      const convId = await ensureConversation();
      if (!convId) {
        return { ok: false };
      }
      nearBottomRef.current = true;
      return chat.sendMessage(convId, transcript, undefined, {
        clientMessageId,
        inputMode: "voice_hands_free",
      });
    },
  });

  // Opt-in auto read-aloud for TEXT mode: ONLY speaks finalized assistant messages
  // and stays strictly quiet while hands-free Voice Mode manages its own playback.
  React.useEffect(() => {
    if (voice.active || !tts.autoRead || chat.sending || stt.busy) return;
    const last = chat.messages[chat.messages.length - 1];
    if (
      !last ||
      last.role !== "ASSISTANT" ||
      last.streaming ||
      lastAutoSpokenIdRef.current === last.id
    ) {
      return;
    }
    lastAutoSpokenIdRef.current = last.id;
    const summary = buildSpokenSummary(last.content, last.structured, speechLang);
    if (summary) tts.speak(last.id, summary);
  }, [voice.active, chat.messages, chat.sending, stt.busy, speechLang, tts]);

  const handleVoiceModeButtonClick = React.useCallback(() => {
    if (voice.active) {
      voice.endSession();
      return;
    }
    let disclosed = false;
    try {
      disclosed = window.localStorage.getItem(VOICE_DISCLOSURE_STORAGE_KEY) === "accepted";
    } catch {
      disclosed = false;
    }
    if (!disclosed) {
      setVoiceConsentOpen(true);
      return;
    }
    voice.startSession({ speakWelcome: true });
  }, [voice]);

  const handleConfirmVoiceConsent = React.useCallback(() => {
    try {
      window.localStorage.setItem(VOICE_DISCLOSURE_STORAGE_KEY, "accepted");
    } catch {
      // ignore storage errors
    }
    setVoiceConsentOpen(false);
    voice.startSession({ speakWelcome: true });
  }, [voice]);

  const scrollToBottom = React.useCallback((smooth = true) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  React.useEffect(() => {
    if (nearBottomRef.current) {
      scrollToBottom(false);
    }
  }, [chat.messages, chat.activeTools, scrollToBottom]);

  function onThreadScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = dist < 120;
    setShowScrollBtn(dist > 200);
  }

  const handleSendText = React.useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || chat.sending) return;
      const convId = await ensureConversation();
      if (!convId) return;
      setDrafts((prev) => ({ ...prev, [convId]: "", __new__: "" }));
      nearBottomRef.current = true;
      await chat.sendMessage(convId, clean);
    },
    [chat, ensureConversation],
  );

  const handleNewChat = React.useCallback(() => {
    voice.endSession();
    stt.cancel();
    tts.stop();
    setActiveConversationId(null);
    chat.resetMessages();
    setTimeout(() => composerRef.current?.focus(), 60);
  }, [chat, stt, tts, voice]);

  const handleSelectConversation = React.useCallback(
    async (id: string) => {
      voice.endSession();
      stt.cancel();
      tts.stop();
      setActiveConversationId(id);
      nearBottomRef.current = true;
      await chat.loadConversation(id);
    },
    [chat, stt, tts, voice],
  );

  const handleDeleteConversation = React.useCallback(
    async (id: string) => {
      const ok = await convs.deleteConversation(id);
      if (ok && activeConversationId === id) {
        voice.endSession();
        setActiveConversationId(null);
        chat.resetMessages();
      }
      return ok;
    },
    [activeConversationId, chat, convs, voice],
  );

  const handleAddRecommendation = React.useCallback(
    async (item: RecommendationCardDTO) => {
      const convId = await ensureConversation();
      if (!convId) return;
      nearBottomRef.current = true;
      await chat.runUiAction(
        {
          conversationId: convId,
          action: "add_dish",
          dishId: item.dish_id,
          quantity: 1,
        },
        `add-${item.dish_id}`,
        `Add ${item.dish_name}`,
      );
    },
    [chat, ensureConversation],
  );

  const handleUpdateCartQuantity = React.useCallback(
    async (dishId: string, nextQty: number) => {
      const convId = await ensureConversation();
      if (!convId) return;
      const safeQty = Math.max(0, Math.min(50, nextQty));
      nearBottomRef.current = true;
      await chat.runUiAction(
        {
          conversationId: convId,
          action: "update_cart_item",
          dishId,
          quantity: safeQty,
          ...(liveCart.cart?.version
            ? { expectedVersion: liveCart.cart.version }
            : {}),
        },
        `qty-${dishId}`,
      );
    },
    [chat, ensureConversation, liveCart.cart],
  );

  const handleReviewOrder = React.useCallback(async () => {
    const convId = await ensureConversation();
    if (!convId) return;
    setMobileCartOpen(false);
    nearBottomRef.current = true;
    await chat.runUiAction(
      { conversationId: convId, action: "review_order" },
      "review_order",
      "Review my order",
    );
  }, [chat, ensureConversation]);

  const handleApprovalDecision = React.useCallback(
    async (pendingActionId: string, decision: "APPROVE" | "DECLINE") => {
      if (!activeConversationId) return;
      nearBottomRef.current = true;
      await chat.runUiAction(
        {
          conversationId: activeConversationId,
          action: "respond_approval",
          pendingActionId,
          decision,
        },
        `${decision === "APPROVE" ? "approve" : "decline"}-${pendingActionId}`,
        decision === "APPROVE" ? "Confirm" : "No, keep it as is",
      );
    },
    [activeConversationId, chat],
  );

  const handleCancelOrder = React.useCallback(
    async (orderId: string) => {
      const convId = await ensureConversation();
      if (!convId) return;
      await chat.runUiAction(
        {
          conversationId: convId,
          action: "cancel_order",
          orderId,
          reason: "Cancelled by user in chat",
        },
        `cancel-${orderId}`,
        "Cancel order",
      );
    },
    [chat, ensureConversation],
  );

  const handleLogout = React.useCallback(async () => {
    if (loggingOut) return;
    voice.endSession();
    stt.cancel();
    tts.stop();
    setLoggingOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      await res.text().catch(() => {});
    } finally {
      window.location.replace("/login");
    }
  }, [loggingOut, stt, tts, voice]);

  function copyText(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  }

  const activePendingId = chat.pendingAction?.id ?? null;
  const firstName = user.name.trim().split(/\s+/)[0] || "there";

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#F5F9FF]">
      {/* Desktop collapsible left sidebar */}
      {sidebarOpen ? (
        <aside className="hidden h-full w-[256px] shrink-0 lg:block">
          <GenieSidebar
            conversations={convs.conversations}
            activeId={activeConversationId}
            loading={convs.loading}
            userName={user.name}
            userEmail={user.email}
            onNewChat={handleNewChat}
            onSelect={(id) => void handleSelectConversation(id)}
            onRename={convs.renameConversation}
            onDelete={handleDeleteConversation}
            onLogout={() => void handleLogout()}
            loggingOut={loggingOut}
            onCollapse={() => setSidebarOpen(false)}
          />
        </aside>
      ) : null}

      {/* Mobile navigation drawer */}
      <MobileSidebarDrawer
        open={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
        conversations={convs.conversations}
        activeId={activeConversationId}
        loading={convs.loading}
        userName={user.name}
        userEmail={user.email}
        onNewChat={handleNewChat}
        onSelect={(id) => void handleSelectConversation(id)}
        onRename={convs.renameConversation}
        onDelete={handleDeleteConversation}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
      />

      {/* Main flexible conversation column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white/95 px-3 backdrop-blur-md sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open conversations"
              className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] text-[#0F172A] hover:bg-[#EFF6FF] lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>

            {!sidebarOpen ? (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
                className="hidden h-9 w-9 items-center justify-center rounded-[10px] text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] lg:inline-flex cursor-pointer"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            ) : null}

            <Link
              href="/onboarding"
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] transition-colors"
              title="Edit delivery location"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {user.defaultAddress?.label ?? "Location"} · {user.city}
              </span>
            </Link>

            <div className="hidden items-center gap-2 sm:flex">
              <DietBadge diet={user.diet} />
              {user.defaultBudgetInr ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FBFF] px-2.5 py-1 text-xs font-semibold text-[#475569]">
                  <Wallet className="h-3 w-3 text-[#2563EB]" />₹
                  {user.defaultBudgetInr.toLocaleString("en-IN")}
                </span>
              ) : null}
              {tts.supported ? (
                <button
                  type="button"
                  onClick={() => {
                    const next = !tts.autoRead;
                    if (!next) tts.stop();
                    tts.setAutoRead(next);
                  }}
                  aria-pressed={tts.autoRead}
                  title={
                    tts.autoRead
                      ? "Auto read-aloud is ON (click to turn off)"
                      : "Enable auto read-aloud for replies"
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer",
                    tts.autoRead
                      ? "border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8]"
                      : "border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FBFF]",
                  )}
                >
                  {tts.autoRead ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden xl:inline">Auto-read</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Distinct hands-free Voice Mode activator */}
            <button
              type="button"
              onClick={handleVoiceModeButtonClick}
              aria-pressed={voice.active}
              aria-label={voice.active ? "End Voice Mode" : "Start Voice Mode"}
              title={
                voice.active
                  ? "End hands-free Voice Mode"
                  : "Start hands-free conversational Voice Mode"
              }
              className={cn(
                "inline-flex h-10 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-all sm:h-9 sm:px-3 cursor-pointer",
                voice.active
                  ? "border-[#2563EB] bg-[#2563EB] text-white shadow-[0_4px_12px_-4px_rgba(37,99,235,0.45)] hover:bg-[#1D4ED8]"
                  : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]",
              )}
            >
              <AudioLines className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">
                {voice.active ? "Voice On" : "Voice Mode"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              aria-label="Open cart"
              className="relative inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#0F172A] hover:bg-[#EFF6FF] lg:hidden cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4 text-[#2563EB]" />
              {liveCart.cart && liveCart.cart.item_count > 0 ? (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#2563EB] px-1.5 text-[11px] font-bold text-white">
                  {liveCart.cart.item_count}
                </span>
              ) : null}
            </button>
          </div>
        </header>

        {/* Hands-free Voice Mode panel (keeps thread, approvals, and cart visible) */}
        {voice.active ? (
          <VoiceModePanel
            state={voice.state}
            stateLabel={voice.stateLabel}
            language={speechLang}
            muted={voice.muted}
            interimTranscript={voice.interimTranscript}
            pendingTranscript={voice.pendingTranscript}
            lastUserCaption={voice.lastUserCaption}
            lastAssistantCaption={voice.lastAssistantCaption}
            notice={voice.notice}
            errorCode={voice.errorCode}
            finalizeDeadlineMs={voice.finalizeDeadlineMs}
            usingFallbackVoice={voice.usingFallbackVoice}
            onLanguageChange={setSpeechLang}
            onToggleMute={voice.toggleMute}
            onInterrupt={voice.interruptSpeaking}
            onKeepSpeaking={voice.keepSpeaking}
            onCancelUtterance={voice.cancelPendingUtterance}
            onRetry={voice.retryFromError}
            onSwitchToTyping={() => {
              voice.endSession();
              setTimeout(() => composerRef.current?.focus(), 60);
            }}
            onEnd={voice.endSession}
          />
        ) : null}

        {/* Conversation thread */}
        <div
          ref={scrollContainerRef}
          onScroll={onThreadScroll}
          data-testid="chat-scroll-container"
          className="relative flex-1 overflow-y-auto px-3 py-4 sm:px-6"
        >
          {chat.error ? (
            <div className="mx-auto mb-3 max-w-3xl">
              <InlineAlert tone="danger" message={chat.error} />
            </div>
          ) : null}

          {chat.loadingHistory ? (
            <div className="mx-auto max-w-3xl space-y-4 py-6">
              <Skeleton className="ml-auto h-12 w-2/5 rounded-[16px]" />
              <Skeleton className="h-28 w-4/5 rounded-[16px]" />
              <Skeleton className="ml-auto h-10 w-1/3 rounded-[16px]" />
            </div>
          ) : chat.messages.length === 0 ? (
            <GenieWelcomeState
              firstName={firstName}
              diet={user.diet}
              city={user.city}
              budgetInr={user.defaultBudgetInr}
              onSelectPrompt={(prompt) => void handleSendText(prompt)}
              disabled={chat.sending}
            />
          ) : (
            <div
              className="mx-auto max-w-3xl space-y-5 pb-4"
              aria-live="polite"
              aria-relevant="additions"
            >
              {chat.messages.map((msg) => {
                if (msg.role === "USER") {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[18px] rounded-br-[4px] bg-[#2563EB] px-4 py-2.5 text-[14.5px] leading-relaxed text-white shadow-[0_2px_8px_-2px_rgba(37,99,235,0.28)] sm:max-w-[72%]">
                        <p className="whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>
                      </div>
                    </div>
                  );
                }

                const isLastStreaming = Boolean(msg.streaming);
                const s = msg.structured;

                return (
                  <div key={msg.id} className="flex items-start gap-2.5 sm:gap-3">
                    <BrandMark size={28} className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      {isLastStreaming && chat.activeTools.length > 0 ? (
                        <LiveToolProgress steps={chat.activeTools} />
                      ) : null}

                      {!isLastStreaming && msg.trace && msg.trace.length > 0 ? (
                        <ToolTracePanel trace={msg.trace} />
                      ) : null}

                      <div
                        className={cn(
                          "rounded-[18px] rounded-tl-[4px] border bg-white px-4 py-3 text-[14.5px] leading-[1.6] text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.04)]",
                          msg.failed
                            ? "border-[#FECACA] bg-[#FEF2F2]/60"
                            : "border-[#E2E8F0]",
                        )}
                      >
                        {s?.type === "approval_required" || s?.type === "order_preview" ? (
                          <p className="text-[13.5px] font-medium text-[#475569]">
                            {s.type === "order_preview"
                              ? "Please review your order summary below before confirming."
                              : "Your approval is needed before making this change."}
                          </p>
                        ) : s?.type === "recommendations" && s.items.length > 0 ? (
                          <>
                            <p className="text-[14px] font-medium text-[#334155]">
                              {s.items.length === 1
                                ? "Here is an eligible option matching your restrictions. You can add it below or ask me to adjust."
                                : `Here are ${s.items.length} eligible options matching your restrictions. Click Add to cart on any card or ask me to add one.`}
                            </p>
                            <p className="sr-only">{msg.content}</p>
                          </>
                        ) : msg.content ? (
                          <p className="whitespace-pre-wrap break-words">
                            {msg.content}
                          </p>
                        ) : isLastStreaming ? (
                          <span className="inline-flex items-center gap-1.5 text-sm text-[#64748B]">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2563EB]" />
                            Thinking…
                          </span>
                        ) : null}

                        {s?.type === "recommendations" && s.items.length > 0 ? (
                          <RecommendationGrid
                            items={s.items}
                            busyKey={chat.actionBusy}
                            onAdd={(item) => void handleAddRecommendation(item)}
                          />
                        ) : null}

                        {s?.type === "order_preview" ? (
                          <OrderPreviewCard
                            payload={s}
                            activePendingId={activePendingId}
                            busyKey={chat.actionBusy}
                            onApprove={(id) =>
                              void handleApprovalDecision(id, "APPROVE")
                            }
                            onDecline={(id) =>
                              void handleApprovalDecision(id, "DECLINE")
                            }
                          />
                        ) : null}

                        {s?.type === "approval_required" ? (
                          <ApprovalCard
                            payload={s}
                            activePendingId={activePendingId}
                            busyKey={chat.actionBusy}
                            onApprove={(id) =>
                              void handleApprovalDecision(id, "APPROVE")
                            }
                            onDecline={(id) =>
                              void handleApprovalDecision(id, "DECLINE")
                            }
                          />
                        ) : null}

                        {s?.type === "order_confirmation" ||
                        s?.type === "order_tracking" ? (
                          <OrderConfirmationAndTrackingCard
                            order={s}
                            busyKey={chat.actionBusy}
                            onCancel={(orderId) => void handleCancelOrder(orderId)}
                          />
                        ) : null}
                      </div>

                      {!isLastStreaming && msg.content ? (
                        <div className="mt-1 flex items-center gap-3 pl-1">
                          <button
                            type="button"
                            onClick={() => copyText(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#64748B] hover:text-[#2563EB] cursor-pointer"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="h-3 w-3 text-[#16A34A]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy
                              </>
                            )}
                          </button>
                          {tts.supported ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (tts.speakingId === msg.id) {
                                  tts.stop();
                                } else {
                                  stt.cancel();
                                  tts.speak(
                                    msg.id,
                                    buildSpokenSummary(
                                      msg.content,
                                      msg.structured,
                                      speechLang,
                                    ),
                                  );
                                }
                              }}
                              aria-label={
                                tts.speakingId === msg.id
                                  ? "Stop reading aloud"
                                  : "Read response aloud"
                              }
                              className={cn(
                                "inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer",
                                tts.speakingId === msg.id
                                  ? "text-[#2563EB]"
                                  : "text-[#64748B] hover:text-[#2563EB]",
                              )}
                            >
                              {tts.speakingId === msg.id ? (
                                <>
                                  <VolumeX className="h-3.5 w-3.5" />
                                  Stop
                                </>
                              ) : (
                                <>
                                  <Volume2 className="h-3.5 w-3.5" />
                                  Listen
                                </>
                              )}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        </div>

        {/* Dedicated non-overlapping jump strip (never overlaps mobile approval/confirm controls) */}
        {showScrollBtn ? (
          <div className="flex shrink-0 justify-center border-t border-[#E2E8F0]/60 bg-[#F5F9FF]/95 py-1.5">
            <button
              type="button"
              onClick={() => {
                nearBottomRef.current = true;
                scrollToBottom(true);
              }}
              aria-label="Scroll to latest message"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-white px-3.5 text-xs font-semibold text-[#1D4ED8] shadow-sm hover:bg-[#EFF6FF] cursor-pointer"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Latest
            </button>
          </div>
        ) : null}

        {/* Sticky composer */}
        <ChatComposer
          ref={composerRef}
          value={currentDraft}
          onChange={setCurrentDraft}
          onSubmit={() => {
            if (stt.busy) return;
            void handleSendText(currentDraft);
          }}
          onStop={chat.stopGeneration}
          sending={chat.sending}
          disabled={voice.active && voice.state === "PROCESSING"}
          voice={{
            supported: stt.supported,
            status: stt.status,
            listening: stt.listening,
            language: speechLang,
            interimTranscript: stt.interimTranscript,
            error: stt.error,
            onLanguageChange: setSpeechLang,
            onStart: () => {
              // Ensure single microphone ownership: exit Voice Mode before manual dictation.
              if (voice.active) voice.endSession();
              stt.start();
            },
            onStop: stt.stop,
            onCancel: stt.cancel,
            onDismissError: stt.clearError,
          }}
        />
      </div>

      <VoiceModeConsentModal
        open={voiceConsentOpen}
        supported={voice.supported}
        onConfirm={handleConfirmVoiceConsent}
        onClose={() => setVoiceConsentOpen(false)}
      />

      {/* Desktop right cart panel */}
      <aside className="hidden h-full w-[332px] shrink-0 border-l border-[#E2E8F0] xl:w-[356px] lg:block">
        <CartPanel
          cart={liveCart.cart}
          loading={liveCart.loading}
          error={liveCart.error}
          busyKey={chat.actionBusy}
          onUpdateQuantity={(dishId, qty) =>
            void handleUpdateCartQuantity(dishId, qty)
          }
          onReviewOrder={() => void handleReviewOrder()}
          onFocusComposer={() => composerRef.current?.focus()}
        />
      </aside>

      {/* Mobile cart drawer */}
      <CartDrawer
        open={mobileCartOpen}
        onClose={() => setMobileCartOpen(false)}
        cart={liveCart.cart}
        loading={liveCart.loading}
        error={liveCart.error}
        busyKey={chat.actionBusy}
        onUpdateQuantity={(dishId, qty) =>
          void handleUpdateCartQuantity(dishId, qty)
        }
        onReviewOrder={() => void handleReviewOrder()}
        onFocusComposer={() => composerRef.current?.focus()}
      />
    </div>
  );
}
