import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { Skeleton } from "@/components/shared/feedback";
import {
  getServerSessionUser,
  isProfileOnboardingComplete,
} from "@/lib/auth/server-session";
import type { SupportedCity } from "@/lib/config/constants";

export const metadata: Metadata = {
  title: "Personalize your profile",
};

async function OnboardingGate() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login");
  }

  return (
    <OnboardingWizard
      initial={{
        name: user.name,
        city: (user.city as SupportedCity | null) ?? null,
        diet: user.diet,
        allergens: user.allergens,
        defaultBudgetInr: user.defaultBudgetInr,
        defaultAddress: user.defaultAddress
          ? {
              id: user.defaultAddress.id,
              label: user.defaultAddress.label,
              street: user.defaultAddress.street,
              city: user.defaultAddress.city as SupportedCity,
              lat: user.defaultAddress.lat,
              lng: user.defaultAddress.lng,
            }
          : null,
        isEditingExisting: isProfileOnboardingComplete(user),
      }}
    />
  );
}

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F5F9FF] px-4 py-10">
          <div className="mx-auto max-w-2xl space-y-6">
            <Skeleton className="h-10 w-44" />
            <Skeleton className="h-[460px] w-full rounded-[24px]" />
          </div>
        </div>
      }
    >
      <OnboardingGate />
    </Suspense>
  );
}
