"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Check, Clock, ShieldCheck, Sparkles } from "lucide-react";
import { FoodImage } from "@/components/food/food-image";
import { DietBadge } from "@/components/shared/diet-badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function LandingHero() {
  return (
    <section className="relative overflow-hidden border-b border-[#E2E8F0]/80 bg-gradient-to-b from-white via-[#F5F9FF] to-[#EFF6FF]/60">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-12 sm:px-6 md:py-16 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:px-8 lg:py-20">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, ease: "easeOut" }}
          className="max-w-xl"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Smart, conversational food ordering</span>
          </div>

          <h1 className="mt-5 text-[clamp(2.35rem,4.8vw,3.75rem)] font-bold leading-[1.08] tracking-[-0.03em] text-[#0F172A]">
            Find your next meal with{" "}
            <span className="text-[#2563EB]">Genie.</span>
          </h1>

          <p className="mt-5 max-w-[34rem] text-[16px] leading-[1.65] text-[#475569] sm:text-[17px]">
            Discover food that fits your taste, budget and dietary preferences,
            all in one conversation.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/signup"
              className={cn(
                buttonVariants({ variant: "primary", size: "lg" }),
                "px-7",
              )}
            >
              Get started
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <a
              href="#how-it-works"
              className={cn(
                buttonVariants({ variant: "secondary", size: "lg" }),
              )}
            >
              See how it works
            </a>
          </div>

          <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm font-medium text-[#475569]">
            <li className="inline-flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#DBEAFE] text-[#1D4ED8]">
                <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
              </span>
              Six Indian cities
            </li>
            <li className="inline-flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#DBEAFE] text-[#1D4ED8]">
                <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
              </span>
              Diet &amp; allergen aware
            </li>
            <li className="inline-flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#DBEAFE] text-[#1D4ED8]">
                <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
              </span>
              Confirms before ordering
            </li>
          </ul>
        </motion.div>

        {/* Illustrative product preview — clearly labeled, zero fake interactive controls */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.08, ease: "easeOut" }}
          className="mx-auto w-full max-w-[460px] lg:mx-0 lg:ml-auto"
          aria-label="Illustrative example of a Genie meal recommendation"
        >
          <div className="overflow-hidden rounded-[24px] border border-[#E2E8F0] bg-white p-4 shadow-[0_18px_48px_-16px_rgba(37,99,235,0.16),0_2px_6px_rgba(15,23,42,0.04)] sm:p-5">
            <div className="mb-3.5 flex items-center justify-between border-b border-[#F1F5F9] pb-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                <span className="h-2 w-2 rounded-full bg-[#2563EB]" aria-hidden="true" />
                Genie Preview
              </span>
              <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-medium text-[#64748B]">
                Illustrative example
              </span>
            </div>

            {/* Sample conversation snippet */}
            <div className="space-y-2.5">
              <div className="ml-auto max-w-[85%] rounded-[16px] rounded-br-[4px] bg-[#2563EB] px-4 py-2.5 text-[13.5px] font-medium leading-snug text-white">
                Something spicy and vegetarian under ₹300.
              </div>
              <div className="mr-auto max-w-[88%] rounded-[16px] rounded-bl-[4px] border border-[#DBEAFE] bg-[#EFF6FF] px-4 py-2.5 text-[13.5px] leading-snug text-[#0F172A]">
                I found a <span className="font-semibold">Mysore Masala Dosa</span>{" "}
                for <span className="font-semibold">₹272</span>.
              </div>
            </div>

            {/* Sample catalogue dish preview */}
            <div className="mt-4 overflow-hidden rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF]">
              <FoodImage
                src="/images/food/masala-dosa.jpg"
                alt="Representative photo for Mysore Masala Dosa served with chutney and sambar"
                width={640}
                height={420}
                priority
                sizes="(max-width: 768px) 92vw, 420px"
                className="aspect-[16/10] w-full"
              />
              <div className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-[16px] font-bold text-[#0F172A]">
                      Mysore Masala Dosa
                    </h3>
                    <p className="mt-0.5 text-[13px] font-medium text-[#64748B]">
                      Sweet Corner 85 · Bengaluru
                    </p>
                  </div>
                  <p className="shrink-0 text-[18px] font-bold tracking-[-0.02em] text-[#0F172A]">
                    ₹272
                  </p>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <DietBadge diet="veg" />
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#475569]">
                      <Clock className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                      ~21 min
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    No listed peanut
                  </span>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
