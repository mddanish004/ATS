"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Field, Input } from "@/components/ui";
import { authClient } from "@/lib/auth/client";

export function AuthForm({
  mode,
  redirectTo,
  footer,
}: {
  mode: "signin" | "signup";
  redirectTo: string;
  footer?: ReactNode;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    try {
      if (mode === "signin") {
        const result = await authClient.signIn.email({ email, password });
        if (result?.error) {
          setError(result.error.message ?? "Unable to sign in. Check your email and password.");
          setLoading(false);
          return;
        }
      } else {
        if (password.length < 8) {
          setError("Password must be at least 8 characters.");
          setLoading(false);
          return;
        }
        const result = await authClient.signUp.email({ email, password, name });
        if (result?.error) {
          setError(result.error.message ?? "Unable to create account.");
          setLoading(false);
          return;
        }
      }
      window.location.assign(redirectTo);
    } catch {
      setError("Something went wrong while contacting authentication. Please try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {mode === "signup" ? (
        <Field label="Full name" htmlFor="name">
          <Input id="name" name="name" required autoComplete="name" placeholder="Your full name" />
        </Field>
      ) : null}
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" required autoComplete="email" placeholder="you@company.com" />
      </Field>
      <Field label="Password" htmlFor="password" hint={mode === "signup" ? "At least 8 characters. Stored and hashed by Neon Auth only." : undefined}>
        <Input
          id="password"
          name="password"
          type="password"
          required
          minLength={mode === "signup" ? 8 : undefined}
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          placeholder="••••••••"
        />
      </Field>
      <Button type="submit" variant="primary" className="w-full" disabled={loading}>
        {loading ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
      </Button>
      {footer ? <div className="pt-1 text-center text-sm text-muted-foreground">{footer}</div> : null}
    </form>
  );
}

export function AuthShell({
  title,
  description,
  children,
  aside,
}: {
  title: string;
  description: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-4 py-10 sm:px-6">
      <div className="grid gap-8 md:grid-cols-[1fr_1.05fr] md:items-center">
        <div className="space-y-4">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">A</span>
            Agentic ATS
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
          <p className="max-w-md text-sm leading-6 text-muted-foreground">{description}</p>
          {aside}
        </div>
        <div className="rounded-xl border border-border bg-card p-6 shadow-sm sm:p-8">{children}</div>
      </div>
    </main>
  );
}
