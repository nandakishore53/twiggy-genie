import { AlertCircle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function LoadingSpinner({
  className,
  label = "Loading…",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)} role="status">
      <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("animate-pulse rounded-[12px] bg-[#E2E8F0]/70", className)}
      aria-hidden="true"
    />
  );
}

export function InlineAlert({
  tone = "danger",
  title,
  message,
  className,
}: {
  tone?: "danger" | "warning" | "info" | "success";
  title?: string;
  message: string;
  className?: string;
}) {
  const styles =
    tone === "danger"
      ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
      : tone === "warning"
        ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
        : tone === "success"
          ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]"
          : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]";

  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-[12px] border px-3.5 py-3 text-sm",
        styles,
        className,
      )}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        <p className="leading-snug">{message}</p>
      </div>
    </div>
  );
}

export function UserAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DBEAFE] text-sm font-bold text-[#1D4ED8] select-none",
        className,
      )}
      aria-hidden="true"
    >
      {initials || "U"}
    </span>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "left",
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  className?: string;
}) {
  return (
    <div
      className={cn(
        align === "center" ? "mx-auto max-w-2xl text-center" : "max-w-2xl",
        className,
      )}
    >
      {eyebrow ? (
        <p className="mb-2.5 text-xs font-bold uppercase tracking-[0.08em] text-[#2563EB]">
          {eyebrow}
        </p>
      ) : null}
      <h2 className="text-[clamp(1.625rem,3vw,2.125rem)] font-bold tracking-[-0.025em] leading-[1.15] text-[#0F172A]">
        {title}
      </h2>
      {description ? (
        <p className="mt-3 text-[15px] leading-relaxed text-[#475569] sm:text-base">
          {description}
        </p>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[20px] border border-[#E2E8F0] bg-white px-6 py-12 text-center">
      <h3 className="text-base font-bold text-[#0F172A]">{title}</h3>
      <p className="mt-2 max-w-md text-sm text-[#64748B]">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
