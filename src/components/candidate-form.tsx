"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Textarea } from "@/components/ui";
import { apiRequest, splitCommaList } from "@/lib/utils";

export function CandidateForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      const created = await apiRequest<{ id: string }>("/api/v1/candidates", {
        method: "POST",
        body: {
          fullName: String(form.get("fullName") ?? "").trim(),
          email: String(form.get("email") ?? "").trim(),
          phone: String(form.get("phone") ?? "").trim() || undefined,
          location: String(form.get("location") ?? "").trim() || undefined,
          headline: String(form.get("headline") ?? "").trim() || undefined,
          summary: String(form.get("summary") ?? "").trim() || undefined,
          totalExperienceYears: String(form.get("years") ?? "").trim() === "" ? undefined : Number(form.get("years")),
          skills: splitCommaList(String(form.get("skills") ?? "")),
        },
      });
      router.push(`/candidates/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add candidate");
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Candidate details</CardTitle>
        <p className="text-xs text-muted-foreground">Manually added candidates can be attached to applications or have resumes uploaded later. Consent should be recorded before external communication.</p>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="cand-full-name">
              <Input id="cand-full-name" name="fullName" required placeholder="Candidate name" />
            </Field>
            <Field label="Email" htmlFor="cand-email">
              <Input id="cand-email" name="email" type="email" required placeholder="candidate@example.com" />
            </Field>
            <Field label="Phone" htmlFor="cand-phone">
              <Input id="cand-phone" name="phone" />
            </Field>
            <Field label="Location" htmlFor="cand-location">
              <Input id="cand-location" name="location" placeholder="City, Country" />
            </Field>
            <Field label="Headline" htmlFor="cand-headline">
              <Input id="cand-headline" name="headline" placeholder="e.g. Backend Engineer" />
            </Field>
            <Field label="Total experience (years)" htmlFor="cand-years">
              <Input id="cand-years" name="years" type="number" min={0} max={60} step="0.5" />
            </Field>
          </div>
          <Field label="Skills" htmlFor="cand-skills" hint="Comma-separated">
            <Input id="cand-skills" name="skills" placeholder="Python, FastAPI, PostgreSQL" />
          </Field>
          <Field label="Summary" htmlFor="cand-summary">
            <Textarea id="cand-summary" name="summary" rows={3} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Add candidate"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
