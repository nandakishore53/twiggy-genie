"use client";

import { Clock, Flame, Plus, ShieldCheck, Star } from "lucide-react";
import { FoodImage } from "@/components/food/food-image";
import { LoadingSpinner } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import type { RecommendationCardDTO } from "@/lib/agent/llm/response-generator";
import { cn } from "@/lib/utils";

function VegDot({ type }: { type?: "veg" | "egg" | "nonveg" }) {
  const color =
    type === "nonveg"
      ? "bg-[#DC2626] border-[#DC2626]"
      : type === "egg"
        ? "bg-[#D97706] border-[#D97706]"
        : "bg-[#16A34A] border-[#16A34A]";
  const label =
    type === "nonveg"
      ? "Non-vegetarian"
      : type === "egg"
        ? "Eggetarian"
        : "Vegetarian";
  return (
    <span
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border bg-white",
        color.split(" ")[1],
      )}
      title={label}
      aria-label={label}
    >
      <span className={cn("h-2 w-2 rounded-full", color.split(" ")[0])} />
    </span>
  );
}

export function FoodRecommendationCard({
  item,
  busy,
  disabled,
  onAdd,
}: {
  item: RecommendationCardDTO;
  busy: boolean;
  disabled: boolean;
  onAdd: (item: RecommendationCardDTO) => void;
}) {
  return (
    <article className="flex flex-col overflow-hidden rounded-[18px] border border-[#E2E8F0] bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] transition-shadow hover:shadow-[0_10px_24px_-12px_rgba(37,99,235,0.18)]">
      <div className="relative">
        <FoodImage
          dishName={item.dish_name}
          cuisine={item.cuisine}
          width={480}
          height={300}
          sizes="(max-width: 640px) 88vw, 280px"
          className="aspect-[16/10] w-full"
        />
        <span className="absolute left-2.5 top-2.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white/95 px-2 text-[11px] font-bold text-[#0F172A] shadow-sm">
          #{item.index}
        </span>
        {item.jain_friendly ? (
          <span className="absolute right-2.5 top-2.5 rounded-full bg-[#F0FDF4]/95 px-2 py-0.5 text-[10.5px] font-semibold text-[#15803D] shadow-sm">
            Jain
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5">
              <VegDot type={item.veg_type} />
            </span>
            <h4 className="line-clamp-2 text-[14.5px] font-bold leading-snug text-[#0F172A]">
              {item.dish_name}
            </h4>
          </div>
          <span className="shrink-0 text-[15px] font-bold text-[#0F172A]">
            ₹{item.price_inr.toLocaleString("en-IN")}
          </span>
        </div>

        <div className="mt-1 flex items-center gap-2 text-xs text-[#64748B]">
          <span className="truncate font-medium">{item.restaurant_name}</span>
          {typeof item.restaurant_rating === "number" ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[#0F172A]">
              <Star className="h-3 w-3 fill-[#F59E0B] text-[#F59E0B]" />
              {item.restaurant_rating.toFixed(1)}
            </span>
          ) : null}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-medium text-[#475569]">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3 text-[#2563EB]" aria-hidden="true" />
            ~{item.eta_minutes} min
          </span>
          {item.spice_level > 0 ? (
            <span className="inline-flex items-center gap-0.5">
              <Flame className="h-3 w-3 text-[#D97706]" aria-hidden="true" />
              Spice {item.spice_level}/5
            </span>
          ) : (
            <span>Mild</span>
          )}
        </div>

        <p className="mt-2 flex items-start gap-1 text-[11px] leading-snug text-[#15803D]">
          <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{item.allergen_note}</span>
        </p>

        <Button
          type="button"
          variant="soft"
          size="sm"
          disabled={disabled || busy}
          onClick={() => onAdd(item)}
          className="mt-3.5 w-full"
        >
          {busy ? (
            <>
              <LoadingSpinner label="Adding" />
              Adding…
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add to cart
            </>
          )}
        </Button>
      </div>
    </article>
  );
}

export function RecommendationGrid({
  items,
  busyKey,
  onAdd,
}: {
  items: readonly RecommendationCardDTO[];
  busyKey: string | null;
  onAdd: (item: RecommendationCardDTO) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => (
        <FoodRecommendationCard
          key={`${item.index}-${item.dish_id}`}
          item={item}
          busy={busyKey === `add-${item.dish_id}`}
          disabled={Boolean(busyKey)}
          onAdd={onAdd}
        />
      ))}
    </div>
  );
}
