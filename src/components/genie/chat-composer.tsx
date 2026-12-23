"use client";

import * as React from "react";
import { ArrowUp, Square } from "lucide-react";

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  sending: boolean;
  disabled?: boolean;
}

export const ChatComposer = React.forwardRef<HTMLTextAreaElement, ChatComposerProps>(
  ({ value, onChange, onSubmit, onStop, sending, disabled }, ref) => {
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
      const el = innerRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
    }, [value]);

    const canSend = value.trim().length > 0 && !sending && !disabled;

    return (
      <div className="shrink-0 bg-gradient-to-t from-[#F5F9FF] via-[#F5F9FF] to-transparent px-3 pb-3 pt-2 sm:px-6 sm:pb-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSubmit();
          }}
          className="mx-auto flex max-w-3xl items-end gap-2 rounded-[22px] border border-[#CBD5E1] bg-white p-2 pl-4 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.12)] transition-colors focus-within:border-[#2563EB] focus-within:ring-3 focus-within:ring-[#DBEAFE]"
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
            className="max-h-[152px] min-h-[28px] flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-snug text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus-visible:outline-none"
          />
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
          Simulated ordering demo · Genie always asks before placing an order.
        </p>
      </div>
    );
  },
);
ChatComposer.displayName = "ChatComposer";
