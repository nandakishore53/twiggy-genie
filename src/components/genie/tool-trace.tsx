"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Wrench,
} from "lucide-react";
import type { SafeToolTraceItem } from "@/lib/agent/conversation-types";
import type { LiveToolStep } from "@/hooks/use-genie-chat";
import { cn } from "@/lib/utils";

const FRIENDLY_LABELS: Record<string, string> = {
  search_restaurants: "Finding restaurants near you",
  get_menu: "Checking available dishes",
  add_to_cart: "Updating your cart",
  view_cart: "Reviewing your cart",
  preview_order: "Preparing your order summary",
  place_order: "Placing your order",
  track_order: "Checking delivery progress",
  cancel_order: "Cancelling your order",
};

export function LiveToolProgress({ steps }: { steps: readonly LiveToolStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div
      className="mb-2.5 flex flex-col gap-1.5 rounded-[14px] border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-2.5"
      aria-live="polite"
    >
      {steps.map((s, idx) => (
        <div
          key={`${s.tool}-${idx}`}
          className="flex items-center justify-between gap-3 text-xs"
        >
          <span className="inline-flex items-center gap-2 font-medium text-[#1E40AF]">
            {s.status === "running" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
            ) : s.status === "failed" ? (
              <AlertCircle className="h-3.5 w-3.5 text-[#DC2626]" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
            )}
            <span>{FRIENDLY_LABELS[s.tool] ?? s.tool}</span>
          </span>
          {s.duration_ms !== undefined ? (
            <span className="font-mono text-[11px] text-[#64748B]">
              {(s.duration_ms / 1000).toFixed(1)}s
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ToolTracePanel({
  trace,
}: {
  trace: readonly SafeToolTraceItem[];
}) {
  const [open, setOpen] = React.useState(false);
  if (!trace || trace.length === 0) return null;

  const totalMs = trace.reduce((sum, t) => sum + (t.duration_ms || 0), 0);
  const hasFailure = trace.some((t) => t.status === "failed");
  const hasApproval = trace.some((t) => t.status === "awaiting_approval");

  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
          hasFailure
            ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
            : hasApproval
              ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
              : "border-[#E2E8F0] bg-[#F8FBFF] text-[#475569] hover:border-[#BFDBFE] hover:text-[#1D4ED8]",
        )}
      >
        {open ? (
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3 w-3" aria-hidden="true" />
        )}
        <Wrench className="h-3 w-3" aria-hidden="true" />
        <span>
          {trace.length} tool {trace.length === 1 ? "step" : "steps"}
        </span>
        <span className="text-[#94A3B8]">·</span>
        <span className="font-mono text-[11px]">{(totalMs / 1000).toFixed(1)}s</span>
      </button>

      {open ? (
        <ul className="mt-2 space-y-1.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FBFF] p-3">
          {trace.map((item, idx) => (
            <li
              key={`${item.tool}-${idx}`}
              className="flex flex-col gap-0.5 border-b border-[#E2E8F0]/70 pb-1.5 last:border-b-0 last:pb-0"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                  {item.status === "completed" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                  ) : item.status === "awaiting_approval" ? (
                    <Clock className="h-3.5 w-3.5 text-[#D97706]" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                  )}
                  <code className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] text-[#1D4ED8]">
                    {item.tool}
                  </code>
                </span>
                <span className="font-mono text-[11px] text-[#64748B]">
                  {item.duration_ms} ms
                </span>
              </div>
              <p className="pl-5 text-[11.5px] text-[#475569]">
                {FRIENDLY_LABELS[item.tool] ?? item.tool} — {item.summary}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
