"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  LocateFixed,
  MapPin,
  ShieldAlert,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { DietBadge, formatAllergenLabel } from "@/components/shared/diet-badge";
import { InlineAlert, LoadingSpinner } from "@/components/shared/feedback";
import {
  KNOWN_ALLERGENS,
  SUPPORTED_CITIES,
  type KnownAllergen,
  type SupportedCity,
  type UserDietValue,
} from "@/lib/config/constants";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import { cn } from "@/lib/utils";

export interface OnboardingInitialData {
  name: string;
  city: SupportedCity | null;
  diet: UserDietValue;
  allergens: string[];
  defaultBudgetInr: number | null;
  defaultAddress: {
    id: string;
    label: string;
    street: string;
    city: SupportedCity;
    lat: number;
    lng: number;
  } | null;
  isEditingExisting: boolean;
}

const DIET_OPTIONS: ReadonlyArray<{
  value: UserDietValue;
  title: string;
  description: string;
  dotColor: string;
}> = [
  {
    value: "veg",
    title: "Vegetarian",
    description: "Plant-based and dairy dishes; excludes meat, poultry, fish, and egg.",
    dotColor: "bg-[#16A34A]",
  },
  {
    value: "nonveg",
    title: "Non-vegetarian",
    description: "All eligible menu items including poultry, meat, seafood, and egg.",
    dotColor: "bg-[#DC2626]",
  },
  {
    value: "jain",
    title: "Jain",
    description: "Strict vegetarian options marked Jain-friendly in the restaurant menu.",
    dotColor: "bg-[#16A34A]",
  },
  {
    value: "eggetarian",
    title: "Eggetarian",
    description: "Vegetarian dishes plus egg-based options; excludes meat and seafood.",
    dotColor: "bg-[#D97706]",
  },
];

const BUDGET_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  value: number | null;
}> = [
  { key: "150", label: "₹150", value: 150 },
  { key: "300", label: "₹300", value: 300 },
  { key: "500", label: "₹500", value: 500 },
  { key: "1000", label: "₹1,000", value: 1000 },
  { key: "custom", label: "Custom amount", value: null },
  { key: "none", label: "No default budget", value: null },
];

const STEP_META = [
  { num: 1, title: "Location", icon: MapPin },
  { num: 2, title: "Diet", icon: UtensilsCrossed },
  { num: 3, title: "Allergies", icon: ShieldAlert },
  { num: 4, title: "Budget", icon: Wallet },
] as const;

export function OnboardingWizard({
  initial,
}: {
  initial: OnboardingInitialData;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  // Step 1 — Location
  const [city, setCity] = React.useState<SupportedCity | null>(
    initial.defaultAddress?.city ?? initial.city ?? null,
  );
  const [addressLabel, setAddressLabel] = React.useState(
    initial.defaultAddress?.label ?? "Home",
  );
  const [street, setStreet] = React.useState(
    initial.defaultAddress?.street ?? "",
  );
  const [geoCoords, setGeoCoords] = React.useState<{
    lat: number;
    lng: number;
    source: "gps" | "saved" | "approx";
  } | null>(
    initial.defaultAddress
      ? {
          lat: initial.defaultAddress.lat,
          lng: initial.defaultAddress.lng,
          source: "saved",
        }
      : null,
  );
  const [geoStatus, setGeoStatus] = React.useState<string | null>(null);
  const [locating, setLocating] = React.useState(false);

  // Step 2 — Diet (never silently pre-selected for fresh onboarding!)
  const [diet, setDiet] = React.useState<UserDietValue | null>(
    initial.isEditingExisting ? initial.diet : null,
  );

  // Step 3 — Allergies (mutually exclusive with "No known allergies")
  const [selectedAllergens, setSelectedAllergens] = React.useState<
    KnownAllergen[]
  >(
    initial.isEditingExisting
      ? (initial.allergens.filter((a) =>
          (KNOWN_ALLERGENS as readonly string[]).includes(a),
        ) as KnownAllergen[])
      : [],
  );
  const [noAllergies, setNoAllergies] = React.useState<boolean>(
    initial.isEditingExisting && initial.allergens.length === 0,
  );

  // Step 4 — Budget
  const initialBudgetPreset = (() => {
    if (!initial.isEditingExisting) return null;
    if (initial.defaultBudgetInr === null) return "none";
    if ([150, 300, 500, 1000].includes(initial.defaultBudgetInr)) {
      return String(initial.defaultBudgetInr);
    }
    return "custom";
  })();
  const [budgetChoice, setBudgetChoice] = React.useState<string | null>(
    initialBudgetPreset,
  );
  const [customBudget, setCustomBudget] = React.useState<string>(
    initial.isEditingExisting &&
      initial.defaultBudgetInr !== null &&
      ![150, 300, 500, 1000].includes(initial.defaultBudgetInr)
      ? String(initial.defaultBudgetInr)
      : "",
  );

  function selectCity(nextCity: SupportedCity) {
    setCity(nextCity);
    setGeoCoords(null);
    setGeoStatus(null);
    setError(null);
  }

  function requestBrowserLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoStatus("Location access is unavailable in this browser. Approximate city coordinates will be used.");
      return;
    }
    setLocating(true);
    setGeoStatus(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          source: "gps",
        });
        setGeoStatus("Device location captured for more accurate delivery estimates.");
        setLocating(false);
      },
      () => {
        setGeoStatus(
          "Location permission was declined or unavailable. Delivery estimates will use the approximate city center.",
        );
        setLocating(false);
      },
      { timeout: 10_000, maximumAge: 60_000 },
    );
  }

  function toggleAllergen(allergen: KnownAllergen) {
    setNoAllergies(false);
    setError(null);
    setSelectedAllergens((prev) =>
      prev.includes(allergen)
        ? prev.filter((item) => item !== allergen)
        : [...prev, allergen],
    );
  }

  function chooseNoAllergies() {
    setSelectedAllergens([]);
    setNoAllergies(true);
    setError(null);
  }

  function resolvedBudgetInr(): number | null | "invalid" {
    if (!budgetChoice) return "invalid";
    if (budgetChoice === "none") return null;
    if (budgetChoice === "custom") {
      const parsed = Number(customBudget.trim());
      if (
        !customBudget.trim() ||
        !Number.isInteger(parsed) ||
        parsed <= 0 ||
        parsed > 1_000_000
      ) {
        return "invalid";
      }
      return parsed;
    }
    return Number(budgetChoice);
  }

  function validateStep(targetStep: 1 | 2 | 3 | 4): string | null {
    if (targetStep === 1) {
      if (!city) return "Please select your delivery city.";
      if (!street.trim()) return "Please enter your street address or area.";
      if (!addressLabel.trim()) return "Please enter an address label (e.g., Home).";
      return null;
    }
    if (targetStep === 2) {
      if (!diet) return "Please choose your dietary preference.";
      return null;
    }
    if (targetStep === 3) {
      if (!noAllergies && selectedAllergens.length === 0) {
        return "Please select any allergens to exclude, or choose 'No known allergies'.";
      }
      return null;
    }
    const b = resolvedBudgetInr();
    if (b === "invalid") {
      return budgetChoice === "custom"
        ? "Please enter a valid positive whole-rupee amount (up to ₹10,00,000)."
        : "Please choose a default budget option or select 'No default budget'.";
    }
    return null;
  }

  function handleNext() {
    const err = validateStep(step);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : s));
  }

  function handleBack() {
    setError(null);
    setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s));
  }

  async function handleFinish() {
    if (submitting) return;
    for (const s of [1, 2, 3, 4] as const) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        setError(err);
        return;
      }
    }

    const budgetValue = resolvedBudgetInr();
    if (budgetValue === "invalid" || !city || !diet) return;

    const coords =
      geoCoords?.source === "gps" || geoCoords?.source === "saved"
        ? { lat: geoCoords.lat, lng: geoCoords.lng }
        : (() => {
            const c = getCityCentroid(city);
            return { lat: c.lat, lng: c.lng };
          })();

    setSubmitting(true);
    setError(null);

    try {
      const profileRes = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          diet,
          allergens: noAllergies ? [] : selectedAllergens,
          budget: budgetValue,
        }),
      });
      const profileJson = (await profileRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!profileRes.ok) {
        setError(
          profileJson.error?.message ??
            "Could not save your preferences. Please try again.",
        );
        return;
      }

      const addressPayload = {
        label: addressLabel.trim(),
        street: street.trim(),
        city,
        lat: coords.lat,
        lng: coords.lng,
        isDefault: true,
      };

      const addrRes = initial.defaultAddress
        ? await fetch(`/api/profile/addresses/${initial.defaultAddress.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(addressPayload),
          })
        : await fetch("/api/profile/addresses", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(addressPayload),
          });
      const addrJson = (await addrRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!addrRes.ok) {
        setError(
          addrJson.error?.message ??
            "Could not save your delivery address. Please try again.",
        );
        return;
      }

      router.replace("/genie");
      router.refresh();
    } catch {
      setError("Network error while saving your profile. Your inputs are still here.");
    } finally {
      setSubmitting(false);
    }
  }

  const finalBudgetPreview = (() => {
    const b = resolvedBudgetInr();
    if (b === "invalid") return "Not selected";
    if (b === null) return "No default limit";
    return `₹${b.toLocaleString("en-IN")}`;
  })();

  return (
    <div className="min-h-screen bg-[#F5F9FF] px-4 py-6 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-2xl">
        <header className="mb-8 flex items-center justify-between">
          <BrandLogo markSize={32} />
          <span className="rounded-full border border-[#DBEAFE] bg-white px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
            Step {step} of 4
          </span>
        </header>

        {/* Progress indicator */}
        <ol
          aria-label="Onboarding progress"
          className="mb-7 grid grid-cols-4 gap-2 sm:gap-3"
        >
          {STEP_META.map((s) => {
            const Icon = s.icon;
            const active = step === s.num;
            const done = step > s.num;
            return (
              <li
                key={s.num}
                aria-current={active ? "step" : undefined}
                className="flex flex-col gap-1.5"
              >
                <div
                  className={cn(
                    "h-1.5 rounded-full transition-colors",
                    done || active ? "bg-[#2563EB]" : "bg-[#DBEAFE]",
                  )}
                />
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "hidden h-5 w-5 items-center justify-center rounded-full sm:inline-flex",
                      done
                        ? "bg-[#2563EB] text-white"
                        : active
                          ? "bg-[#DBEAFE] text-[#1D4ED8]"
                          : "bg-white text-[#94A3B8]",
                    )}
                  >
                    {done ? (
                      <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                    ) : (
                      <Icon className="h-3 w-3" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    className={cn(
                      "text-xs font-semibold",
                      active || done ? "text-[#0F172A]" : "text-[#64748B]",
                    )}
                  >
                    {s.title}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>

        <main className="overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_36px_-16px_rgba(15,23,42,0.08)] sm:p-8">
          {error ? (
            <InlineAlert tone="danger" message={error} className="mb-5" />
          ) : null}

          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {step === 1 ? (
                <div>
                  <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#0F172A] sm:text-[26px]">
                    Where should Genie deliver?
                  </h1>
                  <p className="mt-1.5 text-[15px] text-[#64748B]">
                    Hi {initial.name.split(" ")[0]}, pick your city and delivery
                    address to calculate accurate travel times.
                  </p>

                  <div className="mt-6">
                    <span className="mb-2.5 block text-sm font-semibold text-[#0F172A]">
                      Select city
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Delivery city"
                      className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
                    >
                      {SUPPORTED_CITIES.map((c) => {
                        const selected = city === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => selectCity(c)}
                            className={cn(
                              "flex h-12 items-center justify-between rounded-[12px] border px-3.5 text-sm font-semibold transition-all cursor-pointer",
                              selected
                                ? "border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] ring-2 ring-[#DBEAFE]"
                                : "border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#BFDBFE] hover:bg-[#F8FBFF]",
                            )}
                          >
                            <span>{c}</span>
                            {selected ? (
                              <Check className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-5 grid gap-4 sm:grid-cols-[140px_1fr]">
                    <div>
                      <Label htmlFor="onb-label">Address label</Label>
                      <Input
                        id="onb-label"
                        value={addressLabel}
                        onChange={(e) => setAddressLabel(e.target.value)}
                        placeholder="Home"
                        maxLength={60}
                      />
                    </div>
                    <div>
                      <Label htmlFor="onb-street">Street address or area</Label>
                      <Input
                        id="onb-street"
                        value={street}
                        onChange={(e) => {
                          setStreet(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="12 MG Road, Indiranagar"
                        maxLength={300}
                      />
                    </div>
                  </div>

                  <div className="mt-5 flex flex-col gap-3 rounded-[14px] border border-[#DBEAFE] bg-[#F8FBFF] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 text-xs leading-relaxed text-[#475569]">
                      {geoStatus ? (
                        <p className="font-medium text-[#0F172A]">{geoStatus}</p>
                      ) : city ? (
                        <p>
                          Optional: share your browser location for exact coordinates.
                          Otherwise, delivery estimates use an approximate{" "}
                          <span className="font-semibold text-[#0F172A]">
                            {city} center
                          </span>
                          .
                        </p>
                      ) : (
                        <p>
                          Without browser location permission, delivery estimates use
                          an approximate city center.
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={requestBrowserLocation}
                      disabled={locating || !city}
                      className="shrink-0"
                    >
                      {locating ? (
                        <LoadingSpinner label="Getting location" />
                      ) : (
                        <LocateFixed className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                      )}
                      Use location
                    </Button>
                  </div>
                </div>
              ) : null}

              {step === 2 ? (
                <div>
                  <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#0F172A] sm:text-[26px]">
                    What&apos;s your dietary preference?
                  </h1>
                  <p className="mt-1.5 text-[15px] text-[#64748B]">
                    Genie enforces this rule on every search, cart update, and order
                    preview.
                  </p>

                  <div
                    role="radiogroup"
                    aria-label="Dietary preference"
                    className="mt-6 grid gap-3 sm:grid-cols-2"
                  >
                    {DIET_OPTIONS.map((opt) => {
                      const selected = diet === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            setDiet(opt.value);
                            setError(null);
                          }}
                          className={cn(
                            "flex flex-col items-start rounded-[16px] border p-4 text-left transition-all cursor-pointer",
                            selected
                              ? "border-[#2563EB] bg-[#EFF6FF] ring-2 ring-[#DBEAFE]"
                              : "border-[#E2E8F0] bg-white hover:border-[#BFDBFE] hover:bg-[#F8FBFF]",
                          )}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
                              <span
                                className={cn("h-2.5 w-2.5 rounded-full", opt.dotColor)}
                                aria-hidden="true"
                              />
                              {opt.title}
                            </span>
                            {selected ? (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2563EB] text-white">
                                <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-2 text-xs leading-relaxed text-[#475569]">
                            {opt.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {step === 3 ? (
                <div>
                  <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#0F172A] sm:text-[26px]">
                    Any allergies or exclusions?
                  </h1>
                  <p className="mt-1.5 text-[15px] text-[#64748B]">
                    Select all allergens you want excluded, or confirm you have no
                    known allergies.
                  </p>

                  <div className="mt-6 flex flex-wrap gap-2.5">
                    {KNOWN_ALLERGENS.map((allergen) => {
                      const active = selectedAllergens.includes(allergen);
                      return (
                        <button
                          key={allergen}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleAllergen(allergen)}
                          className={cn(
                            "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-all cursor-pointer",
                            active
                              ? "border-[#2563EB] bg-[#2563EB] text-white"
                              : "border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#2563EB] hover:bg-[#EFF6FF]",
                          )}
                        >
                          {active ? (
                            <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                          ) : null}
                          {formatAllergenLabel(allergen)}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    aria-pressed={noAllergies}
                    onClick={chooseNoAllergies}
                    className={cn(
                      "mt-4 flex h-12 w-full items-center justify-between rounded-[12px] border px-4 text-sm font-semibold transition-all cursor-pointer",
                      noAllergies
                        ? "border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] ring-2 ring-[#DBEAFE]"
                        : "border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#BFDBFE] hover:bg-[#F8FBFF]",
                    )}
                  >
                    <span>No known allergies</span>
                    {noAllergies ? (
                      <Check className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                    ) : null}
                  </button>

                  <p className="mt-4 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs leading-relaxed text-[#64748B]">
                    Ingredient information is based on the available menu data.
                    Dishes with matching listed allergens will be excluded, though
                    we cannot make medical guarantees.
                  </p>
                </div>
              ) : null}

              {step === 4 ? (
                <div>
                  <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#0F172A] sm:text-[26px]">
                    Set an optional default budget
                  </h1>
                  <p className="mt-1.5 text-[15px] text-[#64748B]">
                    Genie will ask before any cart change goes above this amount.
                  </p>

                  <div
                    role="radiogroup"
                    aria-label="Default budget"
                    className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3"
                  >
                    {BUDGET_PRESETS.map((preset) => {
                      const active = budgetChoice === preset.key;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => {
                            setBudgetChoice(preset.key);
                            setError(null);
                          }}
                          className={cn(
                            "flex h-12 items-center justify-center rounded-[12px] border px-3 text-sm font-semibold transition-all cursor-pointer",
                            active
                              ? "border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] ring-2 ring-[#DBEAFE]"
                              : "border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#BFDBFE] hover:bg-[#F8FBFF]",
                          )}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  {budgetChoice === "custom" ? (
                    <div className="mt-4">
                      <Label htmlFor="onb-custom-budget">
                        Custom default budget (INR)
                      </Label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-[#64748B]">
                          ₹
                        </span>
                        <Input
                          id="onb-custom-budget"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={1000000}
                          step={1}
                          value={customBudget}
                          onChange={(e) => {
                            setCustomBudget(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="450"
                          className="pl-8"
                        />
                      </div>
                    </div>
                  ) : null}

                  {/* Summary before saving */}
                  <div className="mt-6 rounded-[16px] border border-[#DBEAFE] bg-[#F8FBFF] p-4">
                    <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-[#2563EB]">
                      Your profile summary
                    </h2>
                    <dl className="mt-3 grid gap-2.5 text-sm sm:grid-cols-2">
                      <div>
                        <dt className="text-xs text-[#64748B]">Location</dt>
                        <dd className="font-semibold text-[#0F172A]">
                          {addressLabel}, {city ?? "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[#64748B]">Diet</dt>
                        <dd className="mt-0.5">
                          {diet ? <DietBadge diet={diet} /> : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[#64748B]">Allergies</dt>
                        <dd className="font-semibold text-[#0F172A]">
                          {noAllergies
                            ? "No known allergies"
                            : selectedAllergens.length > 0
                              ? selectedAllergens.map(formatAllergenLabel).join(", ")
                              : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[#64748B]">Default budget</dt>
                        <dd className="font-semibold text-[#0F172A]">
                          {finalBudgetPreview}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              ) : null}
            </motion.div>
          </AnimatePresence>

          <div className="mt-8 flex items-center justify-between gap-3 border-t border-[#F1F5F9] pt-5">
            {step > 1 ? (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleBack}
                disabled={submitting}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </Button>
            ) : (
              <span />
            )}

            {step < 4 ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleNext}
              >
                Continue
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleFinish}
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <LoadingSpinner label="Saving profile" />
                    Saving…
                  </>
                ) : (
                  <>
                    Save preferences
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
