import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { FoodImage } from "@/components/food/food-image";

interface AuthSplitShellProps {
  imageSrc: string;
  imageAlt: string;
  panelTitle: string;
  panelDescription: string;
  children: React.ReactNode;
}

export function AuthSplitShell({
  imageSrc,
  imageAlt,
  panelTitle,
  panelDescription,
  children,
}: AuthSplitShellProps) {
  return (
    <div className="grid min-h-screen bg-[#F5F9FF] lg:grid-cols-[1.05fr_0.95fr]">
      {/* Form side */}
      <div className="flex flex-col px-4 py-6 sm:px-8 lg:px-14 lg:py-10">
        <header className="flex items-center justify-between">
          <Link
            href="/"
            aria-label="Back to Twiggy Genie home"
            className="inline-flex rounded-[10px] py-1"
          >
            <BrandLogo markSize={34} />
          </Link>
          <Link
            href="/"
            className="text-sm font-medium text-[#64748B] transition-colors hover:text-[#2563EB]"
          >
            Back to home
          </Link>
        </header>

        <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-10">
          {children}
        </main>

        <footer className="text-center text-xs text-[#64748B] lg:text-left">
          Simulated demo platform · No real payments or deliveries
        </footer>
      </div>

      {/* Light-blue visual panel (desktop) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-l border-[#DBEAFE] bg-[#EFF6FF] p-10 lg:flex xl:p-14">
        <div className="max-w-md">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-white px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Preference-first ordering
          </span>
          <h2 className="mt-5 text-[28px] font-bold leading-[1.2] tracking-[-0.025em] text-[#0F172A]">
            {panelTitle}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-[#475569]">
            {panelDescription}
          </p>
        </div>

        <div className="mt-8 overflow-hidden rounded-[24px] border border-[#DBEAFE] bg-white p-3 shadow-[0_20px_50px_-20px_rgba(37,99,235,0.2)]">
          <FoodImage
            src={imageSrc}
            alt={imageAlt}
            width={800}
            height={600}
            priority
            sizes="(min-width: 1024px) 42vw, 100vw"
            className="aspect-[4/3] w-full rounded-[16px]"
          />
          <p className="px-2 pb-1 pt-3 text-xs font-medium text-[#64748B]">
            Representative Indian dish photography · Available across Bengaluru,
            Mumbai, Delhi, Hyderabad, Chennai, and Pune.
          </p>
        </div>
      </aside>
    </div>
  );
}
