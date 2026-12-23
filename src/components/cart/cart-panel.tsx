"use client";

import * as React from "react";
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { FoodImage } from "@/components/food/food-image";
import { LoadingSpinner, Skeleton } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import type { LiveCartState } from "@/hooks/use-live-cart";
import { cn } from "@/lib/utils";

interface CartPanelProps {
  cart: LiveCartState | null;
  loading: boolean;
  error: string | null;
  busyKey: string | null;
  onUpdateQuantity: (dishId: string, nextQty: number) => void;
  onReviewOrder: () => void;
  onFocusComposer: () => void;
  onClose?: () => void;
}

function formatBudgetDisplay(budgetInr: number): string {
  // Display original strict wording naturally if normalized to e.g. 299 -> "Under ₹300"
  if (budgetInr > 0 && budgetInr % 10 === 9 && budgetInr + 1 >= 100) {
    return `Under ₹${(budgetInr + 1).toLocaleString("en-IN")}`;
  }
  return `₹${budgetInr.toLocaleString("en-IN")}`;
}

export function BudgetIndicator({
  totalInr,
  budgetInr,
}: {
  totalInr: number;
  budgetInr: number;
}) {
  const over = totalInr > budgetInr;
  const pct = Math.min(100, Math.round((totalInr / Math.max(1, budgetInr)) * 100));
  const label = formatBudgetDisplay(budgetInr);

  return (
    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FBFF] p-3">
      <div className="flex items-center justify-between text-xs font-medium">
        <span className="text-[#475569]">Budget: {label}</span>
        <span
          className={cn(
            "font-semibold",
            over ? "text-[#DC2626]" : "text-[#15803D]",
          )}
        >
          {over
            ? `₹${(totalInr - budgetInr).toLocaleString("en-IN")} over`
            : `₹${(budgetInr - totalInr).toLocaleString("en-IN")} left`}
        </span>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#DBEAFE]">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-300",
            over ? "bg-[#DC2626]" : pct >= 85 ? "bg-[#D97706]" : "bg-[#2563EB]",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function CartPanel({
  cart,
  loading,
  error,
  busyKey,
  onUpdateQuantity,
  onReviewOrder,
  onFocusComposer,
  onClose,
}: CartPanelProps) {
  const isEmpty = !cart || cart.items.length === 0;
  const hasViolations = Boolean(cart && cart.violations.length > 0);
  const reviewing = busyKey === "review_order";

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-[#E2E8F0] px-5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-[18px] w-[18px] text-[#2563EB]" aria-hidden="true" />
          <h2 className="text-[15px] font-bold text-[#0F172A]">Your cart</h2>
          {cart && cart.item_count > 0 ? (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#EFF6FF] px-1.5 text-[11px] font-bold text-[#1D4ED8]">
              {cart.item_count}
            </span>
          ) : null}
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="flex-1 space-y-3 p-5">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#EFF6FF] text-[#2563EB]">
            <ShoppingBag className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-[16px] font-bold text-[#0F172A]">
            Your cart is waiting
          </h3>
          <p className="mt-1.5 max-w-[220px] text-sm leading-relaxed text-[#64748B]">
            Find something delicious with Genie and it will appear here.
          </p>
          <Button
            type="button"
            variant="soft"
            size="sm"
            onClick={() => {
              onClose?.();
              onFocusComposer();
            }}
            className="mt-5"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Ask Genie for ideas
          </Button>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {error ? (
              <div className="mb-3 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                {error}
              </div>
            ) : null}

            {cart.restaurant ? (
              <div className="mb-4 flex items-center justify-between gap-2 pb-3 border-b border-[#F1F5F9]">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[#0F172A]">
                    {cart.restaurant.name}
                  </p>
                  <p className="text-xs text-[#64748B]">{cart.restaurant.city}</p>
                </div>
                {cart.estimated_eta_minutes ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8]">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    ~{cart.estimated_eta_minutes}m
                  </span>
                ) : null}
              </div>
            ) : null}

            {hasViolations ? (
              <div
                role="alert"
                className="mb-4 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                  <div className="space-y-1">
                    <p className="font-semibold">Cart needs attention</p>
                    {cart.violations.map((v, i) => (
                      <p key={`${v.code}-${i}`}>{v.message}</p>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <ul className="space-y-3.5">
              {cart.items.map((item) => {
                const itemBusy =
                  busyKey === `qty-${item.dish_id}` ||
                  busyKey === `add-${item.dish_id}`;
                return (
                  <li
                    key={item.dish_id}
                    className={cn(
                      "flex items-start gap-3 rounded-[14px] border p-2.5 transition-colors",
                      !item.eligible
                        ? "border-[#FECACA] bg-[#FEF2F2]/60"
                        : "border-[#E2E8F0] bg-[#FFFFFF]",
                    )}
                  >
                    <FoodImage
                      dishName={item.dish_name}
                      cuisine={cart.restaurant?.cuisine}
                      width={72}
                      height={72}
                      sizes="72px"
                      className="h-14 w-14 shrink-0 rounded-[10px]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-[#0F172A]">
                          {item.dish_name}
                        </p>
                        <button
                          type="button"
                          onClick={() => onUpdateQuantity(item.dish_id, 0)}
                          disabled={Boolean(busyKey)}
                          aria-label={`Remove ${item.dish_name}`}
                          className="shrink-0 rounded-[8px] p-1 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-0.5 text-xs text-[#64748B]">
                        ₹{item.unit_price_inr.toLocaleString("en-IN")} each
                      </p>
                      <div className="mt-2 flex items-center justify-between">
                        <div className="inline-flex items-center rounded-[10px] border border-[#E2E8F0] bg-[#F8FBFF]">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateQuantity(item.dish_id, item.quantity - 1)
                            }
                            disabled={Boolean(busyKey)}
                            aria-label={`Decrease quantity of ${item.dish_name}`}
                            className="flex h-7 w-7 items-center justify-center text-[#0F172A] hover:bg-[#DBEAFE] rounded-l-[9px] disabled:opacity-50 cursor-pointer"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="min-w-[26px] text-center text-xs font-bold text-[#0F172A]">
                            {itemBusy ? (
                              <LoadingSpinner className="justify-center" />
                            ) : (
                              item.quantity
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateQuantity(item.dish_id, item.quantity + 1)
                            }
                            disabled={Boolean(busyKey) || item.quantity >= 50}
                            aria-label={`Increase quantity of ${item.dish_name}`}
                            className="flex h-7 w-7 items-center justify-center text-[#0F172A] hover:bg-[#DBEAFE] rounded-r-[9px] disabled:opacity-50 cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                        <span className="text-[13.5px] font-bold text-[#0F172A]">
                          ₹{item.line_total_inr.toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="shrink-0 space-y-3 border-t border-[#E2E8F0] bg-white px-5 py-4">
            {cart.budget_inr ? (
              <BudgetIndicator
                totalInr={cart.total_inr}
                budgetInr={cart.budget_inr}
              />
            ) : null}

            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between text-[#475569]">
                <dt>Subtotal</dt>
                <dd>₹{cart.subtotal_inr.toLocaleString("en-IN")}</dd>
              </div>
              <div className="flex justify-between text-[#64748B] text-xs">
                <dt>Delivery fee</dt>
                <dd>{cart.delivery_fee_inr === 0 ? "Free" : `₹${cart.delivery_fee_inr}`}</dd>
              </div>
              <div className="flex justify-between text-[#64748B] text-xs">
                <dt>Taxes</dt>
                <dd>₹{cart.tax_inr}</dd>
              </div>
              <div className="flex justify-between border-t border-[#F1F5F9] pt-2 text-[15px] font-bold text-[#0F172A]">
                <dt>Total</dt>
                <dd>₹{cart.total_inr.toLocaleString("en-IN")}</dd>
              </div>
            </dl>

            {cart.requires_high_value_confirmation ? (
              <p className="rounded-[10px] bg-[#EFF6FF] px-3 py-2 text-[11.5px] font-medium text-[#1D4ED8]">
                Orders above ₹2,000 require one extra confirmation step before placement.
              </p>
            ) : null}

            <Button
              type="button"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={!cart.checkout_eligible || Boolean(busyKey)}
              onClick={onReviewOrder}
            >
              {reviewing ? (
                <>
                  <LoadingSpinner label="Preparing preview" />
                  Preparing summary…
                </>
              ) : (
                `Review order · ₹${cart.total_inr.toLocaleString("en-IN")}`
              )}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function CartDrawer({
  open,
  onClose,
  ...panelProps
}: Omit<CartPanelProps, "onClose"> & { open: boolean; onClose: () => void }) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Shopping cart"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#0F172A]/35 backdrop-blur-[1px]"
          />
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="relative h-full w-full max-w-[360px] shadow-2xl"
          >
            <CartPanel {...panelProps} onClose={onClose} />
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
