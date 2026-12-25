"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

export function CreateOrgForm({ defaultName }: { defaultName?: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      const data = await apiRequest<{ organization: { id: string }; membership: { id: string } }>(
        "/api/v1/auth/organizations",
        {
          method: "POST",
          body: {
            name: String(form.get("name") ?? ""),
            website: String(form.get("website") ?? ""),
            industry: String(form.get("industry") ?? ""),
            companySize: String(form.get("companySize") ?? ""),
            timezone: String(form.get("timezone") ?? "UTC"),
            fullName: String(form.get("fullName") ?? ""),
          },
        },
      );
      document.cookie = `active_org=${encodeURIComponent(data.organization.id)}; path=/; max-age=31536000; SameSite=Lax`;
      window.location.assign("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create organization");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <Field label="Organization name" htmlFor="org-name">
        <Input id="org-name" name="name" required minLength={2} placeholder="Acme Technologies" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your full name" htmlFor="org-full-name">
          <Input id="org-full-name" name="fullName" required defaultValue={defaultName} placeholder="Your name" />
        </Field>
        <Field label="Industry" htmlFor="org-industry">
          <Input id="org-industry" name="industry" placeholder="Technology" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company size" htmlFor="org-size">
          <Select id="org-size" name="companySize" defaultValue="51-200">
            <option value="1-10">1–10 employees</option>
            <option value="11-50">11–50 employees</option>
            <option value="51-200">51–200 employees</option>
            <option value="201-500">201–500 employees</option>
            <option value="500+">500+ employees</option>
          </Select>
        </Field>
        <Field label="Default timezone" htmlFor="org-timezone">
          <Select id="org-timezone" name="timezone" defaultValue="Asia/Kolkata">
            <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
            <option value="Asia/Singapore">Asia/Singapore</option>
            <option value="UTC">UTC</option>
            <option value="Europe/London">Europe/London</option>
            <option value="America/New_York">America/New_York</option>
          </Select>
        </Field>
      </div>
      <Field label="Website" htmlFor="org-website" hint="Optional">
        <Input id="org-website" name="website" type="url" placeholder="https://company.com" />
      </Field>
      <Button type="submit" variant="primary" disabled={loading}>
        {loading ? "Creating workspace…" : "Create organization"}
      </Button>
      <p className="text-xs text-muted-foreground">
        You will become the organization&apos;s HR Administrator. This creates an isolated tenant workspace in the ATS.
      </p>
    </form>
  );
}

export function OrgChooser({
  memberships,
}: {
  memberships: Array<{ organizationId: string; organizationName: string; role: string }>;
}) {
  function choose(orgId: string) {
    document.cookie = `active_org=${encodeURIComponent(orgId)}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.assign("/dashboard");
  }
  return (
    <div className="space-y-2">
      {memberships.map((m) => (
        <button
          key={m.organizationId}
          type="button"
          onClick={() => choose(m.organizationId)}
          className="flex w-full items-center justify-between rounded-lg border border-border bg-card px-4 py-3 text-left text-sm hover:bg-muted"
        >
          <span>
            <span className="block font-medium">{m.organizationName}</span>
            <span className="block text-xs text-muted-foreground">{m.role.replace("_", " ")}</span>
          </span>
          <span className="text-xs font-medium text-muted-foreground">Continue →</span>
        </button>
      ))}
    </div>
  );
}

export function AcceptInvite({ token, email }: { token: string; email: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ organization: { id: string; name: string }; membership: { id: string } }>(
        "/api/v1/auth/invitations/accept",
        { method: "POST", body: { token } },
      );
      document.cookie = `active_org=${encodeURIComponent(data.organization.id)}; path=/; max-age=31536000; SameSite=Lax`;
      window.location.assign("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to accept invitation");
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-foreground">{email}</span>. Accepting requires that your verified
        account email matches the invited address.
      </p>
      <Button variant="primary" onClick={accept} disabled={loading}>
        {loading ? "Accepting…" : "Accept invitation"}
      </Button>
    </div>
  );
}
