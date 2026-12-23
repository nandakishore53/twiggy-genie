import { cn } from "@/lib/utils";
import type { KnownAllergen, UserDietValue } from "@/lib/config/constants";

const DIET_META: Record<
  UserDietValue,
  { label: string; dotColor: string; bg: string; text: string; border: string }
> = {
  veg: {
    label: "Vegetarian",
    dotColor: "bg-[#16A34A]",
    bg: "bg-[#F0FDF4]",
    text: "text-[#15803D]",
    border: "border-[#BBF7D0]",
  },
  jain: {
    label: "Jain",
    dotColor: "bg-[#16A34A]",
    bg: "bg-[#F0FDF4]",
    text: "text-[#15803D]",
    border: "border-[#BBF7D0]",
  },
  eggetarian: {
    label: "Eggetarian",
    dotColor: "bg-[#D97706]",
    bg: "bg-[#FFFBEB]",
    text: "text-[#B45309]",
    border: "border-[#FDE68A]",
  },
  nonveg: {
    label: "Non-vegetarian",
    dotColor: "bg-[#DC2626]",
    bg: "bg-[#FEF2F2]",
    text: "text-[#B91C1C]",
    border: "border-[#FECACA]",
  },
};

export function DietBadge({
  diet,
  className,
}: {
  diet: UserDietValue;
  className?: string;
}) {
  const m = DIET_META[diet];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none",
        m.bg,
        m.text,
        m.border,
        className,
      )}
    >
      <span className={cn("h-2 w-2 rounded-full", m.dotColor)} aria-hidden="true" />
      {m.label}
    </span>
  );
}

const ALLERGEN_LABELS: Record<KnownAllergen, string> = {
  peanut: "Peanut",
  tree_nut: "Tree nuts",
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  egg: "Egg",
  shellfish: "Shellfish",
};

export function formatAllergenLabel(allergen: string): string {
  return ALLERGEN_LABELS[allergen as KnownAllergen] ?? allergen.replace(/_/g, " ");
}

export function AllergenChip({
  allergen,
  tone = "neutral",
  className,
}: {
  allergen: string;
  tone?: "neutral" | "active" | "warning";
  className?: string;
}) {
  const styles =
    tone === "active"
      ? "border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]"
      : tone === "warning"
        ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
        : "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium",
        styles,
        className,
      )}
    >
      {formatAllergenLabel(allergen)}
    </span>
  );
}
