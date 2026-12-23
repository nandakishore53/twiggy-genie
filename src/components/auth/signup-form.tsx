"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, PasswordInput } from "@/components/ui/input";
import { InlineAlert, LoadingSpinner } from "@/components/shared/feedback";

export function SignupForm() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<{
    name?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const nextErrors: typeof fieldErrors = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      nextErrors.name = "Please enter your full name.";
    } else if (trimmedName.length > 120) {
      nextErrors.name = "Name must be at most 120 characters.";
    }

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = "Please enter a valid email address.";
    }

    if (password.length < 8) {
      nextErrors.password = "Password must be at least 8 characters long.";
    } else if (new TextEncoder().encode(password).length > 72) {
      nextErrors.password = "Password must be 72 bytes or fewer.";
    }

    if (confirmPassword !== password) {
      nextErrors.confirmPassword = "Passwords do not match.";
    }

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          password,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        if (res.status === 409) {
          setFieldErrors({
            email:
              data.error?.message ??
              "An account with this email already exists.",
          });
        } else {
          setFormError(
            data.error?.message ?? "Could not create your account. Please try again.",
          );
        }
        return;
      }

      // Immediately guide the new user through explicit location, diet,
      // allergy, and budget onboarding so no preference is silently assumed.
      router.replace("/onboarding");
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
          Create your account
        </h1>
        <p className="mt-1.5 text-[15px] text-[#64748B]">
          Next, you&apos;ll choose your city, diet, allergies, and optional budget.
        </p>
      </div>

      {formError ? (
        <InlineAlert tone="danger" message={formError} className="mb-5" />
      ) : null}

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="signup-name">Full name</Label>
          <Input
            id="signup-name"
            name="name"
            autoComplete="name"
            placeholder="Ananya Sharma"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? "signup-name-err" : undefined}
            disabled={submitting}
            required
          />
          {fieldErrors.name ? (
            <p id="signup-name-err" className="mt-1.5 text-xs font-medium text-[#DC2626]">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="signup-email">Email address</Label>
          <Input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "signup-email-err" : undefined}
            disabled={submitting}
            required
          />
          {fieldErrors.email ? (
            <p id="signup-email-err" className="mt-1.5 text-xs font-medium text-[#DC2626]">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="signup-password">Password</Label>
          <PasswordInput
            id="signup-password"
            name="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password)
                setFieldErrors((f) => ({ ...f, password: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password ? "signup-password-err" : "signup-password-hint"
            }
            disabled={submitting}
            required
          />
          {fieldErrors.password ? (
            <p
              id="signup-password-err"
              className="mt-1.5 text-xs font-medium text-[#DC2626]"
            >
              {fieldErrors.password}
            </p>
          ) : (
            <p id="signup-password-hint" className="mt-1 text-xs text-[#64748B]">
              Minimum 8 characters (up to 72 bytes).
            </p>
          )}
        </div>

        <div>
          <Label htmlFor="signup-confirm-password">Confirm password</Label>
          <PasswordInput
            id="signup-confirm-password"
            name="confirmPassword"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (fieldErrors.confirmPassword)
                setFieldErrors((f) => ({ ...f, confirmPassword: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.confirmPassword)}
            aria-describedby={
              fieldErrors.confirmPassword ? "signup-confirm-err" : undefined
            }
            disabled={submitting}
            required
          />
          {fieldErrors.confirmPassword ? (
            <p
              id="signup-confirm-err"
              className="mt-1.5 text-xs font-medium text-[#DC2626]"
            >
              {fieldErrors.confirmPassword}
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
              <LoadingSpinner label="Creating account" />
              Creating account…
            </>
          ) : (
            "Continue to preferences"
          )}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-[#64748B]">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
