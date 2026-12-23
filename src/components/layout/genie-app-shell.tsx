"use client";

import * as React from "react";
import Link from "next/link";
import {
  LogOut,
  MapPin,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { BrandLogo } from "@/components/brand/brand-logo";
import {
  AllergenChip,
  DietBadge,
} from "@/components/shared/diet-badge";
import { LoadingSpinner, UserAvatar } from "@/components/shared/feedback";
import { Button, buttonVariants } from "@/components/ui/button";
import type { UserDietValue } from "@/lib/config/constants";
import { cn } from "@/lib/utils";

export interface GenieShellUser {
  name: string;
  email: string | null;
  city: string;
  diet: UserDietValue;
  allergens: string[];
  defaultBudgetInr: number | null;
  defaultAddress: {
    label: string;
    street: string;
    city: string;
  } | null;
}

/**
 * Reusable authenticated application shell ready for Phase 4C.2 (sidebar,
 * streaming chat, live cart, food cards, and order tracking).
 */
export function GenieAppShell({ user }: { user: GenieShellUser }) {
  const [loggingOut, setLoggingOut] = React.useState(false);

  // Prevent browser bfcache from revealing stale private profile details after logout.
  React.useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      await res.text().catch(() => {});
    } finally {
      // Full navigation ensures browser back-button/router cache never shows stale private state.
      window.location.replace("/login");
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F9FF]">
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4 min-w-0">
            <Link href="/genie" aria-label="Twiggy Genie workspace">
              <BrandLogo markSize={32} />
            </Link>
            <span className="hidden items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1D4ED8] sm:inline-flex">
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              {user.city}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/onboarding"
              className={cn(
                buttonVariants({ variant: "secondary", size: "sm" }),
                "hidden sm:inline-flex",
              )}
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              Preferences
            </Link>
            <div className="hidden items-center gap-2.5 md:flex">
              <UserAvatar name={user.name} className="h-9 w-9 text-xs" />
              <span className="max-w-[140px] truncate text-sm font-semibold text-[#0F172A]">
                {user.name}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-label="Sign out"
            >
              {loggingOut ? (
                <LoadingSpinner label="Signing out" />
              ) : (
                <LogOut className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <div className="rounded-[24px] border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_36px_-16px_rgba(15,23,42,0.08)] sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <UserAvatar name={user.name} className="h-12 w-12 text-base" />
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Profile ready
                </span>
                <h1 className="mt-2.5 text-[26px] font-bold tracking-[-0.025em] text-[#0F172A] sm:text-[30px]">
                  Welcome, {user.name.split(" ")[0]}.
                </h1>
                <p className="mt-1 text-[15px] text-[#64748B]">
                  {user.email ? `${user.email} · ` : ""}Your preferences are saved
                  and enforced automatically.
                </p>
              </div>
            </div>

            <Link
              href="/onboarding"
              className={cn(
                buttonVariants({ variant: "soft", size: "md" }),
                "shrink-0 sm:hidden",
              )}
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" />
              Edit preferences
            </Link>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-[#F8FBFF] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <MapPin className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                Delivery location
              </div>
              <p className="mt-2 text-[15px] font-bold text-[#0F172A]">
                {user.defaultAddress?.label ?? "Default"} · {user.city}
              </p>
              <p className="mt-0.5 text-xs text-[#64748B] line-clamp-2">
                {user.defaultAddress?.street ?? "No street address saved"}
              </p>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-[#F8FBFF] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <Sparkles className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                Dietary preference
              </div>
              <div className="mt-2.5">
                <DietBadge diet={user.diet} />
              </div>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-[#F8FBFF] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                Allergy exclusions
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {user.allergens.length > 0 ? (
                  user.allergens.map((a) => (
                    <AllergenChip key={a} allergen={a} tone="active" />
                  ))
                ) : (
                  <span className="text-sm font-semibold text-[#0F172A]">
                    No known allergies
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-[16px] border border-[#E2E8F0] bg-[#F8FBFF] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <Wallet className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                Default budget
              </div>
              <p className="mt-2 text-[15px] font-bold text-[#0F172A]">
                {user.defaultBudgetInr !== null
                  ? `₹${user.defaultBudgetInr.toLocaleString("en-IN")}`
                  : "No default limit"}
              </p>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Confirmed before any increase
              </p>
            </div>
          </div>

          <div className="mt-8 rounded-[18px] border border-[#DBEAFE] bg-[#EFF6FF] p-5 sm:p-6">
            <h2 className="text-[16px] font-bold text-[#0F172A]">
              Your Genie ordering workspace is ready for setup
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#475569]">
              Your account, delivery address, dietary rules, and allergy
              exclusions are securely saved. The full conversational chat, live
              cart, food cards, and order-tracking interface will connect directly
              to this workspace in the next step.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
