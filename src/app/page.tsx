import Link from "next/link";
import {
  ArrowRight,
  Clock,
  MessageSquareText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wallet,
} from "lucide-react";
import { SiteNavbar } from "@/components/navigation/site-navbar";
import { SiteFooter } from "@/components/navigation/site-footer";
import { LandingHero } from "@/components/landing/landing-hero";
import { FoodImage } from "@/components/food/food-image";
import { SectionHeading } from "@/components/shared/feedback";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    number: "01",
    icon: MessageSquareText,
    title: "Tell Genie what you want.",
    description:
      "Describe a craving, cuisine, spice level, or delivery window in plain English or Hinglish.",
  },
  {
    number: "02",
    icon: SlidersHorizontal,
    title: "Review matching food options.",
    description:
      "Every suggestion is filtered against your saved diet, allergy exclusions, and active budget.",
  },
  {
    number: "03",
    icon: ShieldCheck,
    title: "Confirm and track your order.",
    description:
      "Inspect a clear preview before anything is placed, then follow your simulated delivery progress.",
  },
];

const BENEFITS = [
  {
    icon: Sparkles,
    title: "Personalized recommendations",
    description:
      "Remembers your delivery city, cuisine tastes, and active conversation context across turns.",
  },
  {
    icon: ShieldCheck,
    title: "Dietary preference awareness",
    description:
      "Respects Vegetarian, Jain, Eggetarian, and Non-vegetarian profiles along with listed allergen exclusions.",
  },
  {
    icon: Wallet,
    title: "Budget-conscious ordering",
    description:
      "Enforces strict total limits and pauses before any change that exceeds your budget.",
  },
  {
    icon: MessageSquareText,
    title: "Confirmation before checkout",
    description:
      "Never places an order silently. High-value carts above ₹2,000 require an extra confirmation step.",
  },
  {
    icon: Clock,
    title: "Live order tracking",
    description:
      "Track simulated order stages from placed through delivery with clear preparation-plus-travel ETAs.",
  },
];

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-[#F5F9FF]">
      <SiteNavbar />

      <main className="flex-1">
        <LandingHero />

        {/* Section A — How it works */}
        <section
          id="how-it-works"
          className="scroll-mt-20 border-b border-[#E2E8F0] bg-white py-16 sm:py-20 lg:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <SectionHeading
              eyebrow="How it works"
              title="Three calm steps from craving to checkout."
              description="Built to feel effortless while keeping every diet, allergen, and budget rule transparent."
              align="center"
            />

            <div className="mt-12 grid gap-6 md:grid-cols-3 md:gap-8">
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <article
                    key={step.number}
                    className="flex flex-col rounded-[20px] border border-[#E2E8F0] bg-[#F8FBFF] p-6 transition-shadow hover:shadow-[0_8px_24px_-12px_rgba(37,99,235,0.16)] sm:p-7"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#DBEAFE] text-[#2563EB]">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-bold tracking-[0.08em] text-[#94A3B8]">
                        STEP {step.number}
                      </span>
                    </div>
                    <h3 className="mt-5 text-[18px] font-bold tracking-[-0.015em] text-[#0F172A]">
                      {step.title}
                    </h3>
                    <p className="mt-2.5 text-[14.5px] leading-relaxed text-[#475569]">
                      {step.description}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section B — Why Genie */}
        <section id="why-genie" className="scroll-mt-20 py-16 sm:py-20 lg:py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[0.95fr_1.05fr] lg:gap-16 lg:px-8">
            {/* Editorial food photo mosaic */}
            <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
              <div className="space-y-3.5 sm:space-y-4">
                <FoodImage
                  src="/images/food/paneer-tikka.jpg"
                  alt="Representative Paneer Tikka Masala curry served with warm naan"
                  width={560}
                  height={440}
                  sizes="(max-width: 1024px) 46vw, 260px"
                  className="aspect-[4/3] w-full rounded-[18px] border border-[#E2E8F0] shadow-[0_6px_18px_-8px_rgba(15,23,42,0.1)]"
                />
                <FoodImage
                  src="/images/food/pani-puri.jpg"
                  alt="Representative Indian pani puri platter with tangy dips"
                  width={560}
                  height={560}
                  sizes="(max-width: 1024px) 46vw, 260px"
                  className="aspect-square w-full rounded-[18px] border border-[#E2E8F0] shadow-[0_6px_18px_-8px_rgba(15,23,42,0.1)]"
                />
              </div>
              <div className="space-y-3.5 pt-6 sm:space-y-4 sm:pt-8">
                <FoodImage
                  src="/images/food/biryani.jpg"
                  alt="Representative Hyderabadi biryani topped with saffron and herbs"
                  width={560}
                  height={560}
                  sizes="(max-width: 1024px) 46vw, 260px"
                  className="aspect-square w-full rounded-[18px] border border-[#E2E8F0] shadow-[0_6px_18px_-8px_rgba(15,23,42,0.1)]"
                />
                <FoodImage
                  src="/images/food/chole-bhature.jpg"
                  alt="Representative North Indian chole bhature"
                  width={560}
                  height={440}
                  sizes="(max-width: 1024px) 46vw, 260px"
                  className="aspect-[4/3] w-full rounded-[18px] border border-[#E2E8F0] shadow-[0_6px_18px_-8px_rgba(15,23,42,0.1)]"
                />
              </div>
            </div>

            <div>
              <SectionHeading
                eyebrow="Why Genie"
                title="Built for thoughtful ordering, not guesswork."
                description="Genie handles menu checks, constraints, and cart math in the background so you only see food that fits."
              />

              <ul className="mt-8 divide-y divide-[#E2E8F0]/80 border-t border-[#E2E8F0]/80">
                {BENEFITS.map((benefit) => {
                  const Icon = benefit.icon;
                  return (
                    <li
                      key={benefit.title}
                      className="flex items-start gap-4 py-4.5"
                    >
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#EFF6FF] text-[#2563EB]">
                        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-[15.5px] font-bold text-[#0F172A]">
                          {benefit.title}
                        </h3>
                        <p className="mt-1 text-sm leading-relaxed text-[#475569]">
                          {benefit.description}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>

        {/* Section C — Final CTA */}
        <section className="pb-16 sm:pb-20 lg:pb-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-6 rounded-[24px] border border-[#BFDBFE] bg-[#EFF6FF] px-6 py-10 sm:px-10 sm:py-12 md:flex-row md:items-center">
              <div className="max-w-xl">
                <h2 className="text-[clamp(1.625rem,3vw,2.1rem)] font-bold tracking-[-0.025em] leading-[1.15] text-[#0F172A]">
                  Set up your preferences in under a minute.
                </h2>
                <p className="mt-2.5 text-[15px] leading-relaxed text-[#475569]">
                  Choose your city, diet, allergen exclusions, and optional
                  default budget to personalize your Genie experience.
                </p>
              </div>
              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                <Link
                  href="/signup"
                  className={cn(
                    buttonVariants({ variant: "primary", size: "lg" }),
                    "w-full px-7 sm:w-auto",
                  )}
                >
                  Get started
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/login"
                  className={cn(
                    buttonVariants({ variant: "secondary", size: "lg" }),
                    "w-full sm:w-auto",
                  )}
                >
                  Sign in
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
