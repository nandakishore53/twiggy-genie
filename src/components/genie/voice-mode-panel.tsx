"use client";

import * as React from "react";
import {
  AlertCircle,
  Keyboard,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import type { SpeechLang } from "@/hooks/use-speech-recognition";
import {
  VOICE_FINALIZE_WINDOW_MS,
  type VoiceSessionErrorCode,
  type VoiceSessionState,
} from "@/lib/voice/voice-session-logic";
import { cn } from "@/lib/utils";

interface VoiceModePanelProps {
  state: VoiceSessionState;
  stateLabel: string;
  language: SpeechLang;
  muted: boolean;
  interimTranscript: string;
  pendingTranscript: string;
  lastUserCaption: string;
  lastAssistantCaption: string;
  notice: string | null;
  errorCode: VoiceSessionErrorCode | null;
  finalizeDeadlineMs: number | null;
  usingFallbackVoice: boolean;
  onLanguageChange: (lang: SpeechLang) => void;
  onToggleMute: () => void;
  onInterrupt: () => void;
  onKeepSpeaking: () => void;
  onCancelUtterance: () => void;
  onRetry: () => void;
  onSwitchToTyping: () => void;
  onEnd: () => void;
}

/**
 * Stylized animated SVG orb — does NOT fabricate microphone volume readings.
 * Respects `prefers-reduced-motion` via Tailwind `motion-reduce:*`.
 */
function VoiceOrb({ state }: { state: VoiceSessionState }) {
  const isListening = state === "LISTENING" || state === "STARTING";
  const isFinalizing = state === "FINALIZING";
  const isProcessing = state === "PROCESSING";
  const isSpeaking = state === "SPEAKING";
  const isError = state === "ERROR";
  const isPaused = state === "PAUSED";

  return (
    <div
      className="relative flex h-14 w-14 shrink-0 items-center justify-center sm:h-16 sm:w-16"
      aria-hidden="true"
    >
      {/* Expanding halo ring during listening / finalizing */}
      {isListening || isFinalizing ? (
        <span
          className={cn(
            "absolute inset-0 rounded-full bg-[#DBEAFE] motion-reduce:animate-none",
            isListening ? "animate-ping opacity-45" : "animate-pulse opacity-70",
          )}
        />
      ) : null}

      {/* Smooth rotating arc during processing */}
      {isProcessing ? (
        <svg
          className="absolute inset-0 h-full w-full animate-spin motion-reduce:animate-none"
          viewBox="0 0 64 64"
          fill="none"
        >
          <circle
            cx="32"
            cy="32"
            r="28"
            stroke="#DBEAFE"
            strokeWidth="3.5"
          />
          <path
            d="M32 4a28 28 0 0 1 28 28"
            stroke="#2563EB"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <span
          className={cn(
            "absolute inset-1 rounded-full transition-colors duration-300",
            isError
              ? "bg-[#FEE2E2]"
              : isPaused
                ? "bg-[#F1F5F9]"
                : "bg-[#DBEAFE]/80",
          )}
        />
      )}

      {/* Core sphere */}
      <span
        className={cn(
          "relative flex h-10 w-10 items-center justify-center rounded-full shadow-[0_6px_18px_-6px_rgba(37,99,235,0.45)] transition-all duration-300 sm:h-11 sm:w-11",
          isError
            ? "bg-[#DC2626] text-white"
            : isPaused
              ? "bg-[#94A3B8] text-white shadow-none"
              : "bg-gradient-to-br from-[#3B82F6] to-[#2563EB] text-white",
          isListening && "animate-pulse motion-reduce:animate-none",
        )}
      >
        {isSpeaking ? (
          <span className="flex h-5 items-center gap-[3px]">
            <span className="h-2.5 w-[3px] animate-pulse rounded-full bg-white motion-reduce:animate-none" />
            <span className="h-5 w-[3px] animate-pulse rounded-full bg-white delay-75 motion-reduce:animate-none" />
            <span className="h-3.5 w-[3px] animate-pulse rounded-full bg-white delay-150 motion-reduce:animate-none" />
            <span className="h-4.5 w-[3px] animate-pulse rounded-full bg-white delay-100 motion-reduce:animate-none" />
          </span>
        ) : isError ? (
          <AlertCircle className="h-5 w-5" />
        ) : isPaused ? (
          <MicOff className="h-4.5 w-4.5" />
        ) : (
          <Mic className="h-4.5 w-4.5" />
        )}
      </span>
    </div>
  );
}

export function VoiceModePanel({
  state,
  stateLabel,
  language,
  muted,
  interimTranscript,
  pendingTranscript,
  lastUserCaption,
  lastAssistantCaption,
  notice,
  errorCode,
  finalizeDeadlineMs,
  usingFallbackVoice,
  onLanguageChange,
  onToggleMute,
  onInterrupt,
  onKeepSpeaking,
  onCancelUtterance,
  onRetry,
  onSwitchToTyping,
  onEnd,
}: VoiceModePanelProps) {
  const [remainingMs, setRemainingMs] = React.useState(0);

  React.useEffect(() => {
    if (state !== "FINALIZING" || !finalizeDeadlineMs) {
      return;
    }
    const timer = setInterval(() => {
      setRemainingMs(Math.max(0, finalizeDeadlineMs - Date.now()));
    }, 100);
    return () => clearInterval(timer);
  }, [state, finalizeDeadlineMs]);

  const effectiveRemainingMs =
    state === "FINALIZING" && finalizeDeadlineMs
      ? remainingMs > 0
        ? remainingMs
        : VOICE_FINALIZE_WINDOW_MS
      : 0;

  const progressPct =
    state === "FINALIZING" && finalizeDeadlineMs
      ? Math.min(
          100,
          Math.max(
            0,
            ((VOICE_FINALIZE_WINDOW_MS - effectiveRemainingMs) /
              VOICE_FINALIZE_WINDOW_MS) *
              100,
          ),
        )
      : 0;

  const liveTranscript = [pendingTranscript, interimTranscript]
    .filter(Boolean)
    .join(" ")
    .trim();

  return (
    <section
      aria-label="Hands-free Voice Mode"
      data-voice-mode-state={state}
      className="shrink-0 border-b border-[#DBEAFE] bg-gradient-to-b from-[#EFF6FF] to-white px-3 py-3 sm:px-6"
    >
      <div className="mx-auto max-w-3xl rounded-[18px] border border-[#BFDBFE] bg-white p-3.5 shadow-[0_8px_24px_-14px_rgba(37,99,235,0.28)] sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Orb + Status + Captions */}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <VoiceOrb state={state} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "text-sm font-bold tracking-[-0.01em]",
                    state === "ERROR"
                      ? "text-[#B91C1C]"
                      : state === "PAUSED"
                        ? "text-[#475569]"
                        : "text-[#0F172A]",
                  )}
                >
                  {stateLabel}
                </p>
                <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10.5px] font-semibold text-[#1D4ED8] ring-1 ring-[#DBEAFE]">
                  Hands-free
                </span>
                {usingFallbackVoice && language === "hi-IN" ? (
                  <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-medium text-[#92400E] ring-1 ring-[#FDE68A]">
                    Fallback voice
                  </span>
                ) : null}
              </div>

              {/* Live transcript or contextual caption */}
              {liveTranscript ? (
                <p className="mt-1 line-clamp-2 text-[13px] font-medium text-[#1E40AF]">
                  &ldquo;{liveTranscript}&rdquo;
                </p>
              ) : state === "SPEAKING" && lastAssistantCaption ? (
                <p className="mt-1 line-clamp-2 text-[12.5px] text-[#334155]">
                  {lastAssistantCaption}
                </p>
              ) : state === "PROCESSING" && lastUserCaption ? (
                <p className="mt-1 line-clamp-1 text-[12.5px] text-[#475569]">
                  You said: &ldquo;{lastUserCaption}&rdquo;
                </p>
              ) : notice ? (
                <p
                  role={state === "ERROR" ? "alert" : "status"}
                  className={cn(
                    "mt-1 text-[12.5px] leading-snug",
                    state === "ERROR" ? "text-[#991B1B]" : "text-[#475569]",
                  )}
                >
                  {notice}
                </p>
              ) : (
                <p className="mt-1 text-[12.5px] text-[#64748B]">
                  {lastUserCaption
                    ? `Last heard: "${lastUserCaption}"`
                    : "Say what you're craving — orders always ask for explicit confirmation."}
                </p>
              )}
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">
            <button
              type="button"
              onClick={() =>
                onLanguageChange(language === "en-IN" ? "hi-IN" : "en-IN")
              }
              disabled={state === "PROCESSING"}
              aria-label={`Switch voice language (currently ${language === "hi-IN" ? "Hindi" : "English India"})`}
              className="inline-flex h-9 items-center rounded-full border border-[#DBEAFE] bg-[#F8FBFF] px-2.5 text-[11px] font-bold text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-50 cursor-pointer"
            >
              {language === "hi-IN" ? "HI-IN" : "EN-IN"}
            </button>

            {state === "SPEAKING" ? (
              <button
                type="button"
                onClick={onInterrupt}
                aria-label="Interrupt Genie"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                Interrupt
              </button>
            ) : state === "ERROR" ? (
              errorCode !== "unsupported" ? (
                <button
                  type="button"
                  onClick={onRetry}
                  aria-label="Retry voice input"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              ) : null
            ) : (
              <button
                type="button"
                onClick={onToggleMute}
                disabled={state === "PROCESSING"}
                aria-pressed={muted || state === "PAUSED"}
                aria-label={
                  muted || state === "PAUSED"
                    ? "Resume microphone"
                    : "Mute microphone"
                }
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer",
                  muted || state === "PAUSED"
                    ? "border-[#2563EB] bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
                    : "border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FBFF]",
                )}
              >
                {muted || state === "PAUSED" ? (
                  <>
                    <Mic className="h-3.5 w-3.5" />
                    Resume
                  </>
                ) : (
                  <>
                    <MicOff className="h-3.5 w-3.5" />
                    Mute
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onSwitchToTyping}
              title="Switch back to typing"
              aria-label="Switch to typing"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Type</span>
            </button>

            <button
              type="button"
              onClick={onEnd}
              aria-label="End Voice Mode"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">End</span>
            </button>
          </div>
        </div>

        {/* Completion grace window bar (lets user keep speaking or cancel before auto-send) */}
        {state === "FINALIZING" ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E40AF]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-[#DBEAFE]">
                <div
                  className="h-full bg-[#2563EB] transition-all duration-100 motion-reduce:transition-none"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="truncate font-medium">
                Sending in {(effectiveRemainingMs / 1000).toFixed(1)}s…
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onKeepSpeaking}
                className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] ring-1 ring-[#BFDBFE] hover:bg-[#DBEAFE]/50 cursor-pointer"
              >
                Keep speaking
              </button>
              <button
                type="button"
                onClick={onCancelUtterance}
                aria-label="Cancel pending voice message"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#64748B] ring-1 ring-[#E2E8F0] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Safe caption reminder for voice-mode order confirmations */}
        {state === "SPEAKING" && notice ? (
          <p className="mt-2 text-[11.5px] text-[#92400E]">{notice}</p>
        ) : null}
      </div>
    </section>
  );
}
