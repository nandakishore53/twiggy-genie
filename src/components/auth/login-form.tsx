"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, PasswordInput } from "@/components/ui/input";
import { InlineAlert, LoadingSpinner } from "@/components/shared/feedback";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<{
    email?: string;
    password?: string;
  }>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const nextErrors: { email?: string; password?: string } = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = "Please enter a valid email address.";
    }
    if (!password) {
      nextErrors.password = "Please enter your password.";
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
        user?: { city?: string | null; defaultAddress?: unknown };
      };

      if (!res.ok) {
        setFormError(
          data.error?.message ?? "Invalid email or password. Please try again.",
        );
        return;
      }

      const isComplete = Boolean(data.user?.city && data.user?.defaultAddress);
      router.replace(isComplete ? "/genie" : "/onboarding");
      router.refresh();
    } catch {
      setFormError("Unable to reach the server. Please check your connection.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-[24px] border border-[#E2E8F0] bg-white p-6 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.08)] sm:p-8">
      <div className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.025em] text-[#0F172A]">
          Welcome back
        </h1>
        <p className="mt-1.5 text-[15px] text-[#64748B]">
          Sign in to continue with your saved diet, allergies, and delivery city.
        </p>
      </div>

      {formError ? (
        <InlineAlert tone="danger" message={formError} className="mb-5" />
      ) : null}

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="login-email">Email address</Label>
          <Input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((f) => ({ ...f, email: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "login-email-err" : undefined}
            disabled={submitting}
            required
          />
          {fieldErrors.email ? (
            <p id="login-email-err" className="mt-1.5 text-xs font-medium text-[#DC2626]">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="login-password">Password</Label>
          <PasswordInput
            id="login-password"
            name="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((f) => ({ ...f, password: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password ? "login-password-err" : undefined
            }
            disabled={submitting}
            required
          />
          {fieldErrors.password ? (
            <p
              id="login-password-err"
              className="mt-1.5 text-xs font-medium text-[#DC2626]"
            >
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-2 w-full"
          disabled={submitting}
        >
          {submitting ? (
            <>
              <LoadingSpinner label="Signing in" />
              Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-[#64748B]">
        New to Twiggy Genie?{" "}
        <Link
          href="/signup"
          className="font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline"
        >
          Create an account
        </Link>
      </p>
    </div>
  );
}
