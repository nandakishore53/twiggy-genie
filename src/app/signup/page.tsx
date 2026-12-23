import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthSplitShell } from "@/components/auth/auth-split-shell";
import { SignupForm } from "@/components/auth/signup-form";
import { Skeleton } from "@/components/shared/feedback";
import {
  getServerSessionUser,
  isProfileOnboardingComplete,
} from "@/lib/auth/server-session";

export const metadata: Metadata = {
  title: "Create account",
};

async function SignupRedirectGate() {
  const user = await getServerSessionUser();
  if (user) {
    redirect(isProfileOnboardingComplete(user) ? "/genie" : "/onboarding");
  }
  return <SignupForm />;
}

export default function SignupPage() {
  return (
    <AuthSplitShell
      imageSrc="/images/food/paneer-tikka.jpg"
      imageAlt="Representative Paneer Tikka Masala served with warm naan"
      panelTitle="Tell Genie what works for you once."
      panelDescription="Personalize your city, diet, allergies, and optional default budget in four quick steps after creating your account."
    >
      <Suspense fallback={<Skeleton className="h-[520px] w-full rounded-[24px]" />}>
        <SignupRedirectGate />
      </Suspense>
    </AuthSplitShell>
  );
}
