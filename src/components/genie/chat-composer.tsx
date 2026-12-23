"use client";

import * as React from "react";
import { ArrowUp, Loader2, Mic, Square, X } from "lucide-react";
import {
  isSpeechRecognitionBusy,
  type SpeechLang,
  type SpeechRecognitionStatus,
} from "@/hooks/use-speech-recognition";
import { cn } from "@/lib/utils";

interface VoiceComposerControls {
  supported: boolean;
  status: SpeechRecognitionStatus;
  listening: boolean;
  language: SpeechLang;
  interimTranscript: string;
  error: string | null;
  onLanguageChange: (lang: SpeechLang) => void;
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
  onDismissError: () => void;
}

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  sending: boolean;
  disabled?: boolean;
  voice?: VoiceComposerControls;
}

const MIN_TEXTAREA_HEIGHT_PX = 40;
const MAX_TEXTAREA_HEIGHT_PX = 168;

export const ChatComposer = React.forwardRef<HTMLTextAreaElement, ChatComposerProps>(
  ({ value, onChange, onSubmit, onStop, sending, disabled, voice }, ref) => {
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);
    const composingRef = React.useRef(false);

    const setRef = React.useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );

    const measureAndResize = React.useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      // Reset to 0 first so shrinking back to 1 line works cleanly across
      // viewport/orientation changes and after deleting lines.
      el.style.height = "0px";
      const scrollHeight = el.scrollHeight;
      const nextHeight = Math.min(
        Math.max(scrollHeight, MIN_TEXTAREA_HEIGHT_PX),
        MAX_TEXTAREA_HEIGHT_PX,
      );
      el.style.height = `${nextHeight}px`;
      el.style.overflowY =
        scrollHeight > MAX_TEXTAREA_HEIGHT_PX ? "auto" : "hidden";
    }, []);

    React.useLayoutEffect(() => {
      measureAndResize();
    }, [value, measureAndResize]);

    React.useEffect(() => {
      const el = innerRef.current;
      if (!el) return;

      let rafId: number | null = null;
      const schedule = () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(measureAndResize);
      };

      const observer =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(schedule)
          : null;
      observer?.observe(el);
      window.addEventListener("resize", schedule);
      window.visualViewport?.addEventListener("resize", schedule);
      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(schedule);
      }

      return () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        observer?.disconnect();
        window.removeEventListener("resize", schedule);
        window.visualViewport?.removeEventListener("resize", schedule);
      };
    }, [measureAndResize]);

    const voiceStatus: SpeechRecognitionStatus = voice?.status ?? "idle";
    const voiceBusy = isSpeechRecognitionBusy(voiceStatus);
    const canSend =
      value.trim().length > 0 && !sending && !disabled && !voiceBusy;

    const statusLabel =
      voiceStatus === "starting"
        ? `Starting microphone (${voice?.language === "hi-IN" ? "Hindi" : "EN-IN"})…`
        : voiceStatus === "finalizing"
          ? "Finalizing transcript… please wait before sending."
          : voice?.interimTranscript
            ? `Listening (${voice.language === "hi-IN" ? "Hindi" : "EN-IN"}): "${voice.interimTranscript}"`
            : `Listening (${voice?.language === "hi-IN" ? "Hindi" : "English IN"})… review transcript before sending.`;

    return (
      <div className="shrink-0 bg-gradient-to-t from-[#F5F9FF] via-[#F5F9FF] to-transparent px-3 pb-3 pt-2 sm:px-6 sm:pb-4">
        {/* Live voice lifecycle banner (never auto-sends; blocks submit until idle) */}
        {voice && voiceBusy ? (
          <div
            role="status"
            aria-live="polite"
            data-voice-status={voiceStatus}
            className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-2 rounded-[14px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E40AF]"
          >
            <div className="flex min-w-0 items-center gap-2">
              {voiceStatus === "finalizing" || voiceStatus === "starting" ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2563EB] motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <span
                  className="flex h-4 items-center gap-0.5 shrink-0"
                  aria-hidden="true"
                >
                  <span className="h-2 w-0.5 rounded-full bg-[#2563EB] animate-pulse motion-reduce:animate-none" />
                  <span className="h-3.5 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-75 motion-reduce:animate-none" />
                  <span className="h-2.5 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-150 motion-reduce:animate-none" />
                  <span className="h-4 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-100 motion-reduce:animate-none" />
                </span>
              )}
              <span className="min-w-0 break-words font-medium leading-snug">
                {statusLabel}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {voiceStatus === "listening" || voiceStatus === "starting" ? (
                <button
                  type="button"
                  onClick={voice.onStop}
                  aria-label="Stop listening"
                  className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Done
                </button>
              ) : null}
              <button
                type="button"
                onClick={voice.onCancel}
                aria-label="Cancel voice input"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#BFDBFE] bg-white text-[#475569] hover:bg-[#DBEAFE]/50 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : voice?.error ? (
          <div
            role="alert"
            data-voice-status="error"
            className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-2 rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-xs text-[#991B1B]"
          >
            <span className="min-w-0 flex-1">{voice.error}</span>
            <button
              type="button"
              onClick={voice.onDismissError}
              aria-label="Dismiss voice notice"
              className="rounded p-0.5 text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSubmit();
          }}
          className="mx-auto flex max-w-3xl items-end gap-1.5 rounded-[22px] border border-[#CBD5E1] bg-white p-2 pl-3.5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.12)] transition-colors focus-within:border-[#2563EB] focus-within:ring-3 focus-within:ring-[#DBEAFE] sm:gap-2 sm:pl-4"
        >
          <textarea
            ref={setRef}
            rows={1}
            value={value}
            readOnly={voiceBusy}
            onChange={(e) => {
              if (!voiceBusy) onChange(e.target.value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !composingRef.current) {
                e.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            placeholder="Tell Genie what you're craving..."
            aria-label="Message Genie"
            aria-busy={voiceBusy || undefined}
            maxLength={2000}
            className="box-border block max-h-[168px] min-h-[40px] min-w-0 flex-1 resize-none border-0 bg-transparent px-0 py-2 text-[15px] leading-[1.5] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus-visible:outline-none sm:text-[15px]"
          />

          {voice ? (
            <div className="flex shrink-0 items-center gap-1 pb-0.5">
              <button
                type="button"
                onClick={() =>
                  voice.onLanguageChange(
                    voice.language === "en-IN" ? "hi-IN" : "en-IN",
                  )
                }
                disabled={voiceBusy}
                title={`Voice language: ${voice.language === "hi-IN" ? "Hindi (India)" : "English (India)"}. Click to switch.`}
                aria-label={`Switch voice language (currently ${voice.language === "hi-IN" ? "Hindi" : "English India"})`}
                className="h-8 rounded-full border border-[#DBEAFE] bg-[#F8FBFF] px-2 text-[10.5px] font-bold tracking-wide text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {voice.language === "hi-IN" ? "HI" : "EN"}
              </button>
              <button
                type="button"
                onClick={voiceBusy ? voice.onStop : voice.onStart}
                disabled={sending || disabled || voiceStatus === "finalizing"}
                title={
                  !voice.supported
                    ? "Voice input not supported in this browser"
                    : voiceStatus === "finalizing"
                      ? "Finalizing transcript…"
                      : voiceBusy
                        ? "Stop listening"
                        : `Speak your order (${voice.language === "hi-IN" ? "Hindi" : "English India"})`
                }
                aria-label={
                  voiceBusy ? "Stop voice input" : "Start voice input"
                }
                aria-pressed={voiceBusy}
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer",
                  voiceBusy
                    ? "bg-[#DBEAFE] text-[#1D4ED8] ring-2 ring-[#2563EB]"
                    : "bg-[#EFF6FF] text-[#2563EB] hover:bg-[#DBEAFE]",
                )}
              >
                {voiceStatus === "finalizing" ? (
                  <Loader2 className="h-4.5 w-4.5 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Mic className="h-4.5 w-4.5 stroke-[2.2]" />
                )}
              </button>
            </div>
          ) : null}

          <div className="shrink-0 pb-0.5">
            {sending ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop response"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-white transition-transform hover:bg-[#1E293B] active:scale-95 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Send message"
                title={
                  voiceBusy
                    ? "Finish voice input before sending"
                    : "Send message"
                }
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#2563EB] text-white transition-all hover:bg-[#1D4ED8] active:scale-95 disabled:bg-[#CBD5E1] disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowUp className="h-4.5 w-4.5 stroke-[2.5]" />
              </button>
            )}
          </div>
        </form>
        <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-[#64748B]">
          Simulated demo · Genie always asks before placing an order · Voice uses your browser&apos;s speech service (audio is never stored).
        </p>
      </div>
    );
  },
);
ChatComposer.displayName = "ChatComposer";
