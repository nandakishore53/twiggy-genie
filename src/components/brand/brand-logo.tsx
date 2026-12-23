import { cn } from "@/lib/utils";

interface BrandMarkProps {
  className?: string;
  size?: number;
}

/**
 * Original Twiggy Genie vector emblem combining a clean dining cloche silhouette
 * with a subtle four-point AI sparkle on primary blue (#2563EB).
 */
export function BrandMark({ className, size = 36 }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#2563EB" />
      <path
        d="M16 40C16 30.059 23.163 22 32 22C40.837 22 48 30.059 48 40H16Z"
        fill="#FFFFFF"
      />
      <rect x="13" y="42.5" width="38" height="4.5" rx="2.25" fill="#DBEAFE" />
      <circle cx="32" cy="18.5" r="3" fill="#FFFFFF" />
      <path
        d="M47.5 11L49.05 15.45L53.5 17L49.05 18.55L47.5 23L45.95 18.55L41.5 17L45.95 15.45L47.5 11Z"
        fill="#DBEAFE"
      />
    </svg>
  );
}

interface BrandWordmarkProps {
  className?: string;
  tone?: "dark" | "light";
}

export function BrandWordmark({
  className,
  tone = "dark",
}: BrandWordmarkProps) {
  return (
    <span
      className={cn(
        "text-[1.0625rem] font-bold tracking-[-0.02em] leading-none select-none",
        tone === "light" ? "text-white" : "text-[#0F172A]",
        className,
      )}
    >
      Twiggy{" "}
      <span className={tone === "light" ? "text-[#DBEAFE]" : "text-[#2563EB]"}>
        Genie
      </span>
    </span>
  );
}

interface BrandLogoProps {
  className?: string;
  markSize?: number;
  tone?: "dark" | "light";
  subtitle?: string;
}

export function BrandLogo({
  className,
  markSize = 34,
  tone = "dark",
  subtitle,
}: BrandLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark size={markSize} />
      <span className="flex flex-col">
        <BrandWordmark tone={tone} />
        {subtitle ? (
          <span
            className={cn(
              "mt-0.5 text-[11px] font-medium leading-none",
              tone === "light" ? "text-[#DBEAFE]" : "text-[#64748B]",
            )}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </span>
  );
}
