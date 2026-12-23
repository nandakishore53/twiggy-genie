"use client";

import * as React from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function SiteNavbar() {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2E8F0]/90 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center rounded-[10px] py-1 focus-visible:outline-2 focus-visible:outline-[#2563EB]"
          aria-label="Twiggy Genie home"
        >
          <BrandLogo markSize={34} />
        </Link>

        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-2 md:flex"
        >
          <Link
            href="/#how-it-works"
            className="rounded-[10px] px-3.5 py-2 text-sm font-semibold text-[#475569] transition-colors hover:bg-[#EFF6FF] hover:text-[#0F172A]"
          >
            How it works
          </Link>
          <Link
            href="/login"
            className={cn(buttonVariants({ variant: "ghost", size: "md" }))}
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className={cn(buttonVariants({ variant: "primary", size: "md" }))}
          >
            Get started
          </Link>
        </nav>

        <button
          type="button"
          onClick={() => setMobileOpen((o) => !o)}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-drawer"
          aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] border border-[#E2E8F0] bg-white text-[#0F172A] transition-colors hover:bg-[#EFF6FF] md:hidden cursor-pointer"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <AnimatePresence>
        {mobileOpen ? (
          <motion.nav
            id="mobile-nav-drawer"
            aria-label="Mobile navigation"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden border-t border-[#E2E8F0] bg-white md:hidden"
          >
            <div className="flex flex-col gap-2 px-4 py-4">
              <Link
                href="/#how-it-works"
                onClick={() => setMobileOpen(false)}
                className="flex h-11 items-center rounded-[12px] px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
              >
                How it works
              </Link>
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className={cn(
                  buttonVariants({ variant: "secondary", size: "md" }),
                  "w-full justify-center",
                )}
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                onClick={() => setMobileOpen(false)}
                className={cn(
                  buttonVariants({ variant: "primary", size: "md" }),
                  "w-full justify-center",
                )}
              >
                Get started
              </Link>
            </div>
          </motion.nav>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
