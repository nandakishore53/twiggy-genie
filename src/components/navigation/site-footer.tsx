import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-logo";

export function SiteFooter() {
  return (
    <footer className="border-t border-[#E2E8F0] bg-white">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-sm">
            <Link href="/" aria-label="Twiggy Genie home" className="inline-flex">
              <BrandLogo markSize={30} subtitle="AI food ordering across six Indian cities" />
            </Link>
            <p className="mt-3 text-xs leading-relaxed text-[#64748B]">
              Twiggy Genie is a simulated food ordering demonstration built for
              India AI Open 2026 Round 2. No real payments, restaurant
              dispatches, or physical deliveries take place.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
            <Link
              href="/#how-it-works"
              className="font-medium text-[#475569] transition-colors hover:text-[#2563EB]"
            >
              How it works
            </Link>
            <Link
              href="/#why-genie"
              className="font-medium text-[#475569] transition-colors hover:text-[#2563EB]"
            >
              Why Genie
            </Link>
            <Link
              href="/login"
              className="font-medium text-[#475569] transition-colors hover:text-[#2563EB]"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="font-medium text-[#475569] transition-colors hover:text-[#2563EB]"
            >
              Get started
            </Link>
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-[#F1F5F9] pt-5 text-xs text-[#64748B] sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 Twiggy Genie · India AI Open 2026 Demo</p>
          <p>Dish photography is representative only.</p>
        </div>
      </div>
    </footer>
  );
}
