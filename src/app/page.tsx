import Link from "next/link";
import {
  Clock,
  Database,
  MapPin,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { FadeIn } from "@/components/fade-in";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ROADMAP = [
  {
    title: "Foundation & Dataset Tools",
    phase: "Phase 1B",
    status: "In Progress",
    detail:
      "Next.js App Router, strict TypeScript, Prisma 7 schema, env validation, and idempotent dataset validators/seeders.",
    tone: "bg-orange-100 text-orange-800 border-orange-200",
  },
  {
    title: "Neon Database Connection",
    phase: "Phase 1B Setup",
    status: "Pending Credentials",
    detail:
      "Schema and seed scripts are prepared locally; Neon migrations and seeding run once .env.local is configured.",
    tone: "bg-amber-50 text-amber-800 border-amber-200",
  },
  {
    title: "Auth & Commerce API",
    phase: "Phase 2",
    status: "Planned",
    detail:
      "Profiles, JWT auth, city/menu search, ETA math, single-restaurant cart, order simulator, and /api/eval/token.",
    tone: "bg-neutral-100 text-neutral-700 border-neutral-200",
  },
  {
    title: "Guardrails & MCP Server",
    phase: "Phase 3",
    status: "Planned",
    detail:
      "Deterministic safety rules, single-use order confirmations (> ₹2000 challenge), and stateless /mcp endpoint.",
    tone: "bg-neutral-100 text-neutral-700 border-neutral-200",
  },
  {
    title: "Genie AI Assistant & UI",
    phase: "Phase 4",
    status: "Planned",
    detail:
      "Streaming assistant calling the live /mcp tools with readable tool traces, live cart panel, and order tracking.",
    tone: "bg-neutral-100 text-neutral-700 border-neutral-200",
  },
] as const;

const PILLARS = [
  {
    icon: MapPin,
    label: "6 Indian Cities",
    value: "120 restaurants, 3,000 official dishes",
  },
  {
    icon: ShieldCheck,
    label: "Safety First",
    value: "Deterministic allergen, diet & confirmation guardrails (planned)",
  },
  {
    icon: Clock,
    label: "Serverless Tracking",
    value: "Timestamp-driven order lifecycle simulator (planned)",
  },
  {
    icon: Database,
    label: "Persistent State",
    value: "PostgreSQL schema via Prisma 7 (ready for Neon)",
  },
] as const;

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-neutral-50 text-neutral-900">
      <header className="border-b border-neutral-200/80 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-600 text-white shadow-sm"
              aria-hidden="true"
            >
              <UtensilsCrossed className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold leading-none tracking-tight text-neutral-950">
                Twiggy Genie
              </p>
              <p className="mt-0.5 text-xs text-neutral-500">
                India AI Open 2026 · Round 2 Build
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-medium text-orange-700">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Phase 1B · Development Foundation
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-12 px-6 py-14 sm:py-20">
        <FadeIn>
          <section className="max-w-2xl space-y-5">
            <p className="text-xs font-semibold uppercase tracking-widest text-orange-600">
              AI-Powered Food Ordering Platform
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-neutral-950 sm:text-5xl">
              Safer, constraint-aware food ordering — built from the ground up.
            </h1>
            <p className="text-base leading-relaxed text-neutral-600 sm:text-lg">
              This repository is currently in{" "}
              <strong className="font-medium text-neutral-900">Phase 1B</strong>
              : the Next.js foundation, strict TypeScript setup, Prisma 7
              PostgreSQL schema, environment validation, and dataset validation
              scripts are in place. Authentication, Commerce API, MCP server,
              and the Genie AI assistant are planned for upcoming phases.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/api/health"
                className={cn(buttonVariants({ size: "lg" }))}
              >
                Check Health Endpoint
              </Link>
              <a
                href="#status"
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" }),
                )}
              >
                View Build Status
              </a>
            </div>
          </section>
        </FadeIn>

        <FadeIn delay={0.08}>
          <section
            aria-label="Platform pillars"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            {PILLARS.map(({ icon: Icon, label, value }) => (
              <div
                key={label}
                className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs"
              >
                <Icon
                  className="h-5 w-5 text-orange-600"
                  aria-hidden="true"
                />
                <h2 className="mt-3 text-sm font-semibold text-neutral-900">
                  {label}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                  {value}
                </p>
              </div>
            ))}
          </section>
        </FadeIn>

        <FadeIn delay={0.14}>
          <section id="status" aria-labelledby="roadmap-heading" className="space-y-4">
            <div>
              <h2
                id="roadmap-heading"
                className="text-lg font-semibold tracking-tight text-neutral-950"
              >
                Implementation Status
              </h2>
              <p className="mt-1 text-sm text-neutral-600">
                Only Phase 1B foundation components exist today. No AI, MCP, or
                live database features are claimed operational yet.
              </p>
            </div>

            <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs">
              <ul className="divide-y divide-neutral-200">
                {ROADMAP.map((item) => (
                  <li
                    key={item.title}
                    className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-neutral-900">
                          {item.title}
                        </span>
                        <span className="text-xs text-neutral-400">
                          {item.phase}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600">{item.detail}</p>
                    </div>
                    <span
                      className={cn(
                        "inline-flex w-fit shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
                        item.tone,
                      )}
                    >
                      {item.status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </FadeIn>
      </main>

      <footer className="border-t border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-5 text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between">
          <span>Twiggy Genie · Development Preview (Phase 1B)</span>
          <span>Zero-cost free-tier architecture · Next.js &amp; Prisma 7</span>
        </div>
      </footer>
    </div>
  );
}
