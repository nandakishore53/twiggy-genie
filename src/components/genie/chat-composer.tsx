"use client";

import * as React from "react";
import { ArrowUp, Mic, Square, X } from "lucide-react";
import type { SpeechLang } from "@/hooks/use-speech-recognition";
import { cn } from "@/lib/utils";

interface VoiceComposerControls {
  supported: boolean;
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

    React.useEffect(() => {
      const resize = () => {
        const el = innerRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
      };
      resize();
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
    }, [value]);

    const canSend = value.trim().length > 0 && !sending && !disabled;

    return (
      <div className="shrink-0 bg-gradient-to-t from-[#F5F9FF] via-[#F5F9FF] to-transparent px-3 pb-3 pt-2 sm:px-6 sm:pb-4">
        {/* Live listening indicator & interim transcript (never auto-sends) */}
        {voice?.listening ? (
          <div
            role="status"
            aria-live="polite"
            className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-2 rounded-[14px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E40AF]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="flex h-4 items-center gap-0.5 shrink-0"
                aria-hidden="true"
              >
                <span className="h-2 w-0.5 rounded-full bg-[#2563EB] animate-pulse motion-reduce:animate-none" />
                <span className="h-3.5 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-75 motion-reduce:animate-none" />
                <span className="h-2.5 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-150 motion-reduce:animate-none" />
                <span className="h-4 w-0.5 rounded-full bg-[#2563EB] animate-pulse delay-100 motion-reduce:animate-none" />
              </span>
              <span className="truncate font-medium">
                {voice.interimTranscript
                  ? `Listening (${voice.language === "hi-IN" ? "Hindi" : "EN-IN"}): "${voice.interimTranscript}"`
                  : `Listening (${voice.language === "hi-IN" ? "Hindi" : "English IN"})… review transcript before sending.`}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={voice.onStop}
                aria-label="Stop listening"
                className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Done
              </button>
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
            onChange={(e) => onChange(e.target.value)}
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
            maxLength={2000}
            className="max-h-[152px] min-h-[28px] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-snug text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus-visible:outline-none"
          />

          {voice ? (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  voice.onLanguageChange(
                    voice.language === "en-IN" ? "hi-IN" : "en-IN",
                  )
                }
                disabled={voice.listening}
                title={`Voice language: ${voice.language === "hi-IN" ? "Hindi (India)" : "English (India)"}. Click to switch.`}
                aria-label={`Switch voice language (currently ${voice.language === "hi-IN" ? "Hindi" : "English India"})`}
                className="h-8 rounded-full border border-[#DBEAFE] bg-[#F8FBFF] px-2 text-[10.5px] font-bold tracking-wide text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-60 cursor-pointer"
              >
                {voice.language === "hi-IN" ? "HI" : "EN"}
              </button>
              <button
                type="button"
                onClick={voice.listening ? voice.onStop : voice.onStart}
                disabled={sending || disabled}
                title={
                  !voice.supported
                    ? "Voice input not supported in this browser"
                    : voice.listening
                      ? "Stop listening"
                      : `Speak your order (${voice.language === "hi-IN" ? "Hindi" : "English India"})`
                }
                aria-label={voice.listening ? "Stop voice input" : "Start voice input"}
                aria-pressed={voice.listening}
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer",
                  voice.listening
                    ? "bg-[#DBEAFE] text-[#1D4ED8] ring-2 ring-[#2563EB]"
                    : "bg-[#EFF6FF] text-[#2563EB] hover:bg-[#DBEAFE]",
                )}
              >
                <Mic className="h-4.5 w-4.5 stroke-[2.2]" />
              </button>
            </div>
          ) : null}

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
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#2563EB] text-white transition-all hover:bg-[#1D4ED8] active:scale-95 disabled:bg-[#CBD5E1] disabled:cursor-not-allowed cursor-pointer"
            >
              <ArrowUp className="h-4.5 w-4.5 stroke-[2.5]" />
            </button>
          )}
        </form>
        <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-[#64748B]">
          Simulated demo · Genie always asks before placing an order · Voice uses your browser&apos;s speech service (audio is never stored).
        </p>
      </div>
    );
  },
);
ChatComposer.displayName = "ChatComposer";
