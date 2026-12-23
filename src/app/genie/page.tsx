import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { GenieWorkspace } from "@/components/genie/genie-workspace";
import { Skeleton } from "@/components/shared/feedback";
import { listConversations } from "@/lib/agent/conversation-service";
import {
  getServerSessionUser,
  isProfileOnboardingComplete,
} from "@/lib/auth/server-session";

export const metadata: Metadata = {
  title: "Genie",
};

async function GenieWorkspaceGate() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/login");
  }
  if (!isProfileOnboardingComplete(user)) {
    redirect("/onboarding");
  }

  const initialList = await listConversations(user.id, { page: 1, limit: 50 });

  return (
    <GenieWorkspace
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
      initialConversations={initialList.conversations.map((c) => ({
        id: c.id,
        title: c.title,
        state: c.state,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      }))}
    />
  );
}

export default function GeniePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh w-full bg-[#F5F9FF]">
          <div className="hidden w-[256px] border-r border-[#E2E8F0] bg-white p-4 lg:block">
            <Skeleton className="h-9 w-36" />
            <Skeleton className="mt-4 h-10 w-full" />
            <Skeleton className="mt-6 h-8 w-full" />
            <Skeleton className="mt-2 h-8 w-4/5" />
          </div>
          <div className="flex flex-1 flex-col p-6">
            <Skeleton className="mx-auto my-auto h-64 w-full max-w-2xl rounded-[24px]" />
          </div>
          <div className="hidden w-[332px] border-l border-[#E2E8F0] bg-white p-4 lg:block">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="mt-6 h-48 w-full rounded-[16px]" />
          </div>
        </div>
      }
    >
      <GenieWorkspaceGate />
    </Suspense>
  );
}
