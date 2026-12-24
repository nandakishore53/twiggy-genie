"use client";

import * as React from "react";
import { AudioLines, CheckCircle2, Mic, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface VoiceModeConsentModalProps {
  open: boolean;
  supported: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function VoiceModeConsentModal({
  open,
  supported,
  onConfirm,
  onClose,
}: VoiceModeConsentModalProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/35 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-consent-title"
    >
      <div className="w-full max-w-md rounded-[22px] border border-[#DBEAFE] bg-white p-6 shadow-[0_20px_50px_-15px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#DBEAFE]">
              <AudioLines className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="voice-consent-title"
                className="text-[18px] font-bold tracking-[-0.02em] text-[#0F172A]"
              >
                Start hands-free Voice Mode
              </h2>
              <p className="text-xs text-[#64748B]">
                Natural turn-based voice ordering with Genie
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close voice mode introduction"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-5 space-y-2.5 text-[13.5px] leading-snug text-[#334155]">
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
            <span>
              Genie automatically listens again after finishing each reply.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
            <span>
              Completed speech is sent automatically after a brief pause so you
              can finish sentences and allergies.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
            <span>
              Your browser&apos;s speech service may process microphone audio.
              Twiggy Genie never stores raw audio recordings.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
            <span>
              You can mute, pause, switch to typing, or end Voice Mode at any
              time.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
            <span>
              Orders still require explicit spoken confirmation (for example,{" "}
              <strong className="font-semibold text-[#0F172A]">
                &ldquo;Confirm my order&rdquo;
              </strong>{" "}
              or{" "}
              <strong className="font-semibold text-[#0F172A]">
                &ldquo;Haan, order confirm kar do&rdquo;
              </strong>
              ). A bare &ldquo;yes&rdquo; won&apos;t place an order.
            </span>
          </li>
        </ul>

        {!supported ? (
          <div className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
            Your browser doesn&apos;t expose Web Speech Recognition. You can keep
            using text chat or click the microphone button when available.
          </div>
        ) : null}

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" onClick={onClose}>
            Keep typing
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={onConfirm}
          >
            <AudioLines className="h-4 w-4" aria-hidden="true" />
            {supported ? "Start Voice Mode" : "View fallback"}
          </Button>
        </div>
      </div>
    </div>
  );
}
