"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  ReceiptText,
  ShieldAlert,
  Truck,
  XCircle,
} from "lucide-react";
import { LoadingSpinner } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { useOrderTracking } from "@/hooks/use-order-tracking";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import { cn } from "@/lib/utils";

type PreviewPayload = Extract<StructuredAssistantPayload, { type: "order_preview" }>;
type ApprovalPayload = Extract<
  StructuredAssistantPayload,
  { type: "approval_required" }
>;
type ConfirmationPayload = Extract<
  StructuredAssistantPayload,
  { type: "order_confirmation" }
>;
type TrackingPayload = Extract<
  StructuredAssistantPayload,
  { type: "order_tracking" }
>;

function useIsExpired(expiresAt?: string): boolean {
  const [expired, setExpired] = React.useState(false);

  React.useEffect(() => {
    if (!expiresAt) return;
    const target = Date.parse(expiresAt);
    if (!Number.isFinite(target)) return;

    const remaining = target - Date.now();
    if (remaining <= 0) {
      const immediate = setTimeout(() => setExpired(true), 0);
      return () => clearTimeout(immediate);
    }

    const timer = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [expiresAt]);

  return expired;
}

export function OrderPreviewCard({
  payload,
  activePendingId,
  busyKey,
  onApprove,
  onDecline,
}: {
  payload: PreviewPayload;
  activePendingId: string | null;
  busyKey: string | null;
  onApprove: (pendingActionId: string) => void;
  onDecline: (pendingActionId: string) => void;
}) {
  const isExpired = useIsExpired(payload.expires_at);
  const isActive =
    Boolean(payload.pending_action_id) &&
    activePendingId === payload.pending_action_id &&
    !isExpired;
  const approving = busyKey === `approve-${payload.pending_action_id}`;
  const declining = busyKey === `decline-${payload.pending_action_id}`;

  return (
    <section
      aria-label="Order preview"
      className="mt-3 overflow-hidden rounded-[18px] border border-[#BFDBFE] bg-white shadow-[0_6px_20px_-10px_rgba(37,99,235,0.18)]"
    >
      <div className="flex items-center justify-between border-b border-[#EFF6FF] bg-[#EFF6FF]/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <ReceiptText className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
          <h4 className="text-sm font-bold text-[#0F172A]">
            {payload.restaurant_name ?? "Order summary"}
          </h4>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          ~{payload.estimated_eta_minutes} min
        </span>
      </div>

      <div className="p-4">
        {payload.items && payload.items.length > 0 ? (
          <ul className="space-y-1.5 border-b border-[#F1F5F9] pb-3 text-sm">
            {payload.items.map((item, idx) => (
              <li
                key={`${item.dish_name}-${idx}`}
                className="flex items-center justify-between gap-3"
              >
                <span className="text-[#0F172A]">
                  <span className="font-semibold">{item.quantity} ×</span>{" "}
                  {item.dish_name}
                </span>
                <span className="font-semibold text-[#0F172A]">
                  ₹{item.line_total_inr.toLocaleString("en-IN")}
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        <dl className="mt-3 space-y-1 text-xs text-[#475569]">
          {payload.delivery_address ? (
            <div className="flex items-start justify-between gap-3">
              <dt className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3 text-[#2563EB]" />
                Delivery
              </dt>
              <dd className="text-right font-medium text-[#0F172A]">
                {payload.delivery_address.approximate_location
                  ? `Approx. ${payload.delivery_address.city} center`
                  : `${payload.delivery_address.label}, ${payload.delivery_address.city}`}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt>Delivery fee &amp; taxes</dt>
            <dd>
              ₹{((payload.delivery_fee_inr ?? 0) + (payload.tax_inr ?? 0)).toLocaleString("en-IN")}
            </dd>
          </div>
          <div className="flex justify-between pt-1.5 text-[15px] font-bold text-[#0F172A]">
            <dt>Total</dt>
            <dd>₹{payload.total_inr.toLocaleString("en-IN")}</dd>
          </div>
        </dl>

        {payload.requires_high_value_confirmation ? (
          <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
            <span>
              Orders above ₹2,000 require one extra confirmation step after you
              approve this preview.
            </span>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2.5">
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={!isActive || Boolean(busyKey)}
            onClick={() =>
              payload.pending_action_id && onApprove(payload.pending_action_id)
            }
          >
            {approving ? (
              <>
                <LoadingSpinner label="Confirming" />
                Confirming…
              </>
            ) : (
              `Confirm order · ₹${payload.total_inr.toLocaleString("en-IN")}`
            )}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={!isActive || Boolean(busyKey)}
            onClick={() =>
              payload.pending_action_id && onDecline(payload.pending_action_id)
            }
          >
            {declining ? "Cancelling…" : "Go back"}
          </Button>
        </div>

        {!isActive ? (
          <p className="mt-2.5 text-[11.5px] font-medium text-[#64748B]">
            {isExpired
              ? "This preview has expired. Ask Genie to review your order again."
              : "This preview is no longer active."}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function ApprovalCard({
  payload,
  activePendingId,
  busyKey,
  onApprove,
  onDecline,
}: {
  payload: ApprovalPayload;
  activePendingId: string | null;
  busyKey: string | null;
  onApprove: (pendingActionId: string) => void;
  onDecline: (pendingActionId: string) => void;
}) {
  const isExpired = useIsExpired(payload.expires_at);
  const isActive =
    Boolean(payload.pending_action_id) &&
    activePendingId === payload.pending_action_id &&
    !isExpired;
  const isHighValue = payload.action_type === "HIGH_VALUE_CONFIRMATION";
  const isSwitch = payload.action_type === "RESTAURANT_SWITCH";
  const isBudget = payload.action_type === "BUDGET_OVERRIDE";
  const isCancelOrder = payload.action_type === "CANCEL_ORDER";

  const title = isCancelOrder
    ? "Cancel this order?"
    : isHighValue
      ? "Final high-value confirmation"
      : isSwitch
        ? "Switch restaurants?"
        : isBudget
          ? "Increase budget for this order?"
          : "Confirmation needed";

  const approveLabel = isCancelOrder
    ? "Confirm cancellation"
    : isHighValue
      ? payload.total_inr
        ? `Confirm ₹${payload.total_inr.toLocaleString("en-IN")} order`
        : "Confirm order"
      : isSwitch
        ? "Switch restaurant"
        : isBudget
          ? "Increase budget for this order"
          : "Confirm";

  const declineLabel = isCancelOrder
    ? "Keep my order"
    : isHighValue
      ? "Go back"
      : isSwitch
        ? "Keep current cart"
        : isBudget
          ? "Keep current budget"
          : "Cancel";

  return (
    <section
      aria-label={title}
      className={cn(
        "mt-3 rounded-[18px] border p-4 shadow-sm",
        isCancelOrder
          ? "border-[#FECACA] bg-[#FEF2F2]/70"
          : isHighValue
            ? "border-[#FDE68A] bg-[#FFFBEB]"
            : "border-[#BFDBFE] bg-[#EFF6FF]/60",
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle
          className={cn(
            "mt-0.5 h-5 w-5 shrink-0",
            isCancelOrder
              ? "text-[#DC2626]"
              : isHighValue
                ? "text-[#D97706]"
                : "text-[#2563EB]",
          )}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-bold text-[#0F172A]">{title}</h4>
          <p className="mt-1 text-sm leading-relaxed text-[#334155]">
            {payload.message}
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <Button
              type="button"
              variant="primary"
              size="md"
              className={
                isCancelOrder
                  ? "bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                  : undefined
              }
              disabled={!isActive || Boolean(busyKey)}
              onClick={() =>
                payload.pending_action_id && onApprove(payload.pending_action_id)
              }
            >
              {busyKey === `approve-${payload.pending_action_id}` ? (
                <>
                  <LoadingSpinner label="Confirming" />
                  Confirming…
                </>
              ) : (
                approveLabel
              )}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={!isActive || Boolean(busyKey)}
              onClick={() =>
                payload.pending_action_id && onDecline(payload.pending_action_id)
              }
            >
              {busyKey === `decline-${payload.pending_action_id}`
                ? "Updating…"
                : declineLabel}
            </Button>
          </div>

          {!isActive ? (
            <p className="mt-2.5 text-[11.5px] font-medium text-[#64748B]">
              {isExpired
                ? "This approval request has expired and cannot be submitted."
                : "This approval request is no longer active."}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

const STAGE_LABELS: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

const ORDER_STAGES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export function OrderConfirmationAndTrackingCard({
  order,
  busyKey,
  onCancel,
}: {
  order: ConfirmationPayload | TrackingPayload;
  busyKey: string | null;
  onCancel: (orderId: string) => void;
}) {
  const [copiedOrderNum, setCopiedOrderNum] = React.useState(false);
  const { tracking, connected } = useOrderTracking(order.order_id, true);
  const status = tracking?.status ?? order.status;
  const progress =
    tracking?.progress_percent ??
    ("progress_percent" in order ? order.progress_percent : 10);
  const canCancel = tracking?.can_cancel ?? order.can_cancel ?? false;
  const isCancelled = status === "CANCELLED";
  const isDelivered = status === "DELIVERED";
  const currentIdx = ORDER_STAGES.indexOf(status as (typeof ORDER_STAGES)[number]);
  const eta =
    tracking?.estimated_eta_minutes ??
    order.estimated_eta_minutes ??
    null;

  const copyOrderNumber = () => {
    if (!order.order_number) return;
    navigator.clipboard?.writeText(order.order_number).catch(() => {});
    setCopiedOrderNum(true);
    setTimeout(() => setCopiedOrderNum(false), 1500);
  };

  return (
    <section
      aria-label={`Order ${order.order_number ?? ""} tracking`}
      className="mt-3 overflow-hidden rounded-[18px] border border-[#E2E8F0] bg-white shadow-[0_6px_20px_-12px_rgba(15,23,42,0.1)]"
    >
      <div
        className={cn(
          "flex items-center justify-between border-b px-4 py-3",
          isCancelled
            ? "border-[#FECACA] bg-[#FEF2F2]"
            : isDelivered
              ? "border-[#BBF7D0] bg-[#F0FDF4]"
              : "border-[#DBEAFE] bg-[#EFF6FF]/70",
        )}
      >
        <div className="flex items-center gap-2">
          {isCancelled ? (
            <XCircle className="h-4.5 w-4.5 text-[#DC2626]" />
          ) : isDelivered ? (
            <CheckCircle2 className="h-4.5 w-4.5 text-[#16A34A]" />
          ) : (
            <Truck className="h-4.5 w-4.5 text-[#2563EB]" />
          )}
          <div>
            <p className="text-sm font-bold text-[#0F172A]">
              {STAGE_LABELS[status] ?? status}
            </p>
            {order.order_number ? (
              <div className="flex items-center gap-1.5">
                <p className="font-mono text-[11px] text-[#64748B]">
                  {order.order_number}
                </p>
                <button
                  type="button"
                  onClick={copyOrderNumber}
                  aria-label="Copy order number"
                  title="Copy order number"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[#64748B] hover:bg-white/80 hover:text-[#2563EB] cursor-pointer"
                >
                  {copiedOrderNum ? (
                    <Check className="h-3 w-3 text-[#16A34A]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            ) : null}
          </div>
        </div>
        <div className="text-right">
          {typeof order.total_inr === "number" ? (
            <p className="text-sm font-bold text-[#0F172A]">
              ₹{order.total_inr.toLocaleString("en-IN")}
            </p>
          ) : null}
          {connected && !isDelivered && !isCancelled ? (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#15803D]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#16A34A]" />
              Live
            </span>
          ) : null}
        </div>
      </div>

      <div className="p-4">
        {"restaurant_name" in order && order.restaurant_name ? (
          <p className="mb-3 text-xs font-medium text-[#475569]">
            From <span className="font-semibold text-[#0F172A]">{order.restaurant_name}</span>
            {eta ? ` · Est. delivery ~${eta} min` : ""}
          </p>
        ) : eta ? (
          <p className="mb-3 text-xs font-medium text-[#475569]">
            Estimated delivery: ~{eta} min
          </p>
        ) : null}

        {!isCancelled ? (
          <div>
            <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-[#EFF6FF]">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500",
                  isDelivered ? "bg-[#16A34A]" : "bg-[#2563EB]",
                )}
                style={{ width: `${Math.max(8, progress)}%` }}
              />
            </div>
            <ol className="grid grid-cols-5 gap-1 text-center">
              {ORDER_STAGES.map((stage, idx) => {
                const done = idx <= currentIdx;
                return (
                  <li key={stage} className="flex flex-col items-center gap-1">
                    <span
                      className={cn(
                        "flex h-4 w-4 items-center justify-center rounded-full text-[9px]",
                        done
                          ? isDelivered
                            ? "bg-[#16A34A] text-white"
                            : "bg-[#2563EB] text-white"
                          : "bg-[#E2E8F0] text-[#94A3B8]",
                      )}
                    >
                      {done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] leading-tight",
                        done ? "font-semibold text-[#0F172A]" : "text-[#64748B]",
                      )}
                    >
                      {stage === "OUT_FOR_DELIVERY"
                        ? "On way"
                        : stage.charAt(0) + stage.slice(1).toLowerCase()}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="text-xs font-medium text-[#991B1B]">
            This order was cancelled (simulated full refund).
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3">
          <span className="text-[11px] text-[#64748B]">
            Simulated demo tracking updates
          </span>
          {canCancel && !isCancelled ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={Boolean(busyKey)}
              onClick={() => onCancel(order.order_id)}
              className="text-[#DC2626] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
            >
              {busyKey === `cancel-${order.order_id}` ? (
                <>
                  <LoadingSpinner label="Cancelling" />
                  Cancelling…
                </>
              ) : (
                "Cancel order"
              )}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
