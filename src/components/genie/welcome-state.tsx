"use client";

import * as React from "react";
import { Clock, Flame, Leaf, Sparkles, Star, Utensils } from "lucide-react";
import type { UserDietValue } from "@/lib/config/constants";

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function buildSuggestions(
  diet: UserDietValue,
  budgetInr: number | null,
): Array<{ label: string; prompt: string; icon: React.ComponentType<{ className?: string }> }> {
  const displayBudget =
    budgetInr && budgetInr > 0 && budgetInr % 10 === 9 && budgetInr + 1 >= 100
      ? budgetInr + 1
      : budgetInr;
  const budgetText = displayBudget ? `under ₹${displayBudget}` : "under ₹300";
  const base = [
    {
      label: `Something spicy ${budgetText}`,
      prompt: `Find something spicy ${budgetText}`,
      icon: Flame,
    },
    {
      label: "Food arriving within 30 minutes",
      prompt: "Find food arriving within 30 minutes",
      icon: Clock,
    },
    {
      label: "Highly rated restaurants nearby",
      prompt: "Show highly rated restaurants nearby",
      icon: Star,
    },
    {
      label: "Something mild and comforting",
      prompt: "Find something less spicy and comforting",
      icon: Utensils,
    },
  ];

  if (diet === "jain") {
    return [
      {
        label: "Suggest a Jain-friendly dinner",
        prompt: "Suggest a Jain-friendly dinner",
        icon: Leaf,
      },
      ...base.slice(0, 3),
    ];
  }
  if (diet === "veg" || diet === "eggetarian") {
    return [
      {
        label: "A light vegetarian meal",
        prompt: "Find a light vegetarian meal",
        icon: Leaf,
      },
      ...base.slice(0, 3),
    ];
  }
  return [
    {
      label: "Popular biryani options",
      prompt: "Find popular biryani options",
      icon: Sparkles,
    },
    ...base.slice(0, 3),
  ];
}

export function GenieWelcomeState({
  firstName,
  diet,
  city,
  budgetInr,
  onSelectPrompt,
  disabled,
}: {
  firstName: string;
  diet: UserDietValue;
  city: string;
  budgetInr: number | null;
  onSelectPrompt: (prompt: string) => void;
  disabled: boolean;
}) {
  const greeting = React.useSyncExternalStore(
    () => () => {},
    getTimeGreeting,
    () => "Hello",
  );

  const suggestions = buildSuggestions(diet, budgetInr);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center px-4 py-10 text-center sm:py-16">
      <div className="inline-flex items-center gap-2 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8]">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        <span>
          {greeting}, {firstName}
        </span>
      </div>

      <h1 className="mt-5 text-[clamp(1.75rem,3.4vw,2.35rem)] font-bold tracking-[-0.025em] leading-[1.15] text-[#0F172A]">
        What are you craving today?
      </h1>
      <p className="mt-3 max-w-md text-[15px] leading-relaxed text-[#64748B]">
        Tell me what you&apos;d like to eat in {city}, and I&apos;ll find options
        that fit your taste, budget and preferences.
      </p>

      <div className="mt-8 grid w-full max-w-xl gap-2.5 sm:grid-cols-2">
        {suggestions.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.label}
              type="button"
              disabled={disabled}
              onClick={() => onSelectPrompt(s.prompt)}
              className="group flex min-h-[56px] items-center gap-3 rounded-[16px] border border-[#E2E8F0] bg-white px-4 py-3 text-left text-sm font-semibold text-[#0F172A] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-[#93C5FD] hover:bg-[#F8FBFF] hover:shadow-[0_6px_16px_-8px_rgba(37,99,235,0.2)] disabled:opacity-50 cursor-pointer"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#EFF6FF] text-[#2563EB] transition-colors group-hover:bg-[#DBEAFE]">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="leading-snug">{s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
