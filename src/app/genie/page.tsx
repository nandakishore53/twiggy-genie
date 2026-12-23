import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { GenieAppShell } from "@/components/layout/genie-app-shell";
import { Skeleton } from "@/components/shared/feedback";
import {
  getServerSessionUser,
  isProfileOnboardingComplete,
} from "@/lib/auth/server-session";

export const metadata: Metadata = {
  title: "Workspace",
};

async function GenieWorkspaceGate() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login");
  }
  if (!isProfileOnboardingComplete(user)) {
    redirect("/onboarding");
  }

  return (
    <GenieAppShell
      user={{
        name: user.name,
        email: user.email,
        city: user.city!,
        diet: user.diet,
        allergens: user.allergens,
        defaultBudgetInr: user.defaultBudgetInr,
        defaultAddress: user.defaultAddress
          ? {
              label: user.defaultAddress.label,
              street: user.defaultAddress.street,
              city: user.defaultAddress.city,
            }
          : null,
      }}
    />
  );
}

export default function GeniePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F5F9FF] px-4 py-10">
          <div className="mx-auto max-w-5xl space-y-6">
            <Skeleton className="h-14 w-full rounded-[16px]" />
            <Skeleton className="h-[320px] w-full rounded-[24px]" />
          </div>
        </div>
      }
    >
      <GenieWorkspaceGate />
    </Suspense>
  );
}
