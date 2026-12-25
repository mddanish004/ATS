"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { authClient } from "@/lib/auth/client";
import { apiRequest } from "@/lib/utils";

export function CandidateRegisterForm({
  organizations,
  signedIn,
  email: initialEmail,
}: {
  organizations: Array<{ id: string; name: string; slug: string }>;
  signedIn: boolean;
  email?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const fullName = String(form.get("fullName") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const organizationId = String(form.get("organizationId") ?? "");
    const phone = String(form.get("phone") ?? "").trim();
    const location = String(form.get("location") ?? "").trim();
    const headline = String(form.get("headline") ?? "").trim();
    const summary = String(form.get("summary") ?? "").trim();
    if (!form.get("consent")) {
      setError("Please consent to the candidate privacy notice to create your profile.");
      setLoading(false);
      return;
    }
    try {
      if (!signedIn) {
        if (password.length < 8) throw new Error("Password must be at least 8 characters.");
        const result = await authClient.signUp.email({ email, password, name: fullName });
        if (result?.error) throw new Error(result.error.message ?? "Unable to create account");
      }
      await apiRequest("/api/v1/auth/candidate-profile", {
        method: "POST",
        body: {
          organizationId,
          fullName,
          phone: phone || undefined,
          location: location || undefined,
          headline: headline || undefined,
          summary: summary || undefined,
          consent: true,
          consentVersion: "v1",
        },
      });
      window.location.assign("/candidate/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to register");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {!signedIn ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor="cand-name">
            <Input id="cand-name" name="fullName" required autoComplete="name" placeholder="Your full name" />
          </Field>
          <Field label="Email" htmlFor="cand-email">
            <Input id="cand-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
          </Field>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Full name" htmlFor="cand-name">
            <Input id="cand-name" name="fullName" required autoComplete="name" placeholder="Your full name" />
          </Field>
          <p className="text-xs text-muted-foreground">Creating a candidate profile for {initialEmail}.</p>
        </div>
      )}
      {!signedIn ? (
        <Field label="Password" htmlFor="cand-password" hint="At least 8 characters. Handled by Neon Auth only.">
          <Input id="cand-password" name="password" type="password" required minLength={8} autoComplete="new-password" />
        </Field>
      ) : null}
      <Field label="Organization" htmlFor="cand-org" hint="Choose the hiring organization you want to share your profile with.">
        <Select id="cand-org" name="organizationId" required defaultValue={organizations[0]?.id}>
          {organizations.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" htmlFor="cand-phone">
          <Input id="cand-phone" name="phone" placeholder="+91 …" />
        </Field>
        <Field label="Location" htmlFor="cand-location">
          <Input id="cand-location" name="location" placeholder="City, Country" />
        </Field>
      </div>
      <Field label="Professional headline" htmlFor="cand-headline" hint="Optional">
        <Input id="cand-headline" name="headline" placeholder="e.g. Backend Engineer" />
      </Field>
      <Field label="Summary" htmlFor="cand-summary" hint="Optional — you can also upload a resume from your profile.">
        <Textarea id="cand-summary" name="summary" rows={3} placeholder="Short professional summary" />
      </Field>
      <label className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3 text-sm">
        <input type="checkbox" name="consent" className="mt-0.5 h-4 w-4 accent-current" />
        <span>
          I consent to the processing of my candidate data for recruitment by the selected organization. I understand I
          can withdraw consent or request deletion from my profile.
        </span>
      </label>
      <Button type="submit" variant="primary" disabled={loading || organizations.length === 0}>
        {loading ? "Creating profile…" : signedIn ? "Create candidate profile" : "Create candidate account"}
      </Button>
      {organizations.length === 0 ? (
        <p className="text-xs text-muted-foreground">No organization currently has published jobs available for registration.</p>
      ) : null}
    </form>
  );
}
