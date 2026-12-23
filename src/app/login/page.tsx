import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthSplitShell } from "@/components/auth/auth-split-shell";
import { LoginForm } from "@/components/auth/login-form";
import { Skeleton } from "@/components/shared/feedback";
import {
  getServerSessionUser,
  isProfileOnboardingComplete,
} from "@/lib/auth/server-session";

export const metadata: Metadata = {
  title: "Sign in",
};

async function LoginRedirectGate() {
  const user = await getServerSessionUser();
  if (user) {
    redirect(isProfileOnboardingComplete(user) ? "/genie" : "/onboarding");
  }
  return <LoginForm />;
}

export default function LoginPage() {
  return (
    <AuthSplitShell
      imageSrc="/images/food/idli-sambar.jpg"
      imageAlt="Representative South Indian idlis served with sambar and coconut chutney"
      panelTitle="Your saved tastes and safety rules, ready when you are."
      panelDescription="Every meal suggestion honors your dietary preference, listed allergy exclusions, and budget automatically."
    >
      <Suspense fallback={<Skeleton className="h-[420px] w-full rounded-[24px]" />}>
        <LoginRedirectGate />
      </Suspense>
    </AuthSplitShell>
  );
}
