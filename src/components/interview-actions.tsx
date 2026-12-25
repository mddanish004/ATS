"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

type Slot = { start: string; end: string };

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function ScheduleInterviewForm({
  applications,
  interviewers,
}: {
  applications: Array<{ id: string; label: string }>;
  interviewers: Array<{ id: string; fullName: string; role: string }>;
}) {
  const router = useRouter();
  const tz = useMemo(() => browserTimezone(), []);
  const defaultStart = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return toLocalInput(d.toISOString());
  }, []);
  const defaultEnd = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
    return toLocalInput(d.toISOString());
  }, []);

  const [applicationId, setApplicationId] = useState(applications[0]?.id ?? "");
  const [interviewerId, setInterviewerId] = useState(interviewers[0]?.id ?? "");
  const [interviewType, setInterviewType] = useState("technical");
  const [scheduledStart, setScheduledStart] = useState(defaultStart);
  const [scheduledEnd, setScheduledEnd] = useState(defaultEnd);
  const [timezone, setTimezone] = useState(tz);
  const [meetingUrl, setMeetingUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotProvider, setSlotProvider] = useState<string | null>(null);

  async function checkAvailability() {
    setError(null);
    setBusy("availability");
    try {
      const now = new Date();
      const end = new Date(now.getTime() + 7 * 86_400_000);
      const params = new URLSearchParams({
        startDate: now.toISOString(),
        endDate: end.toISOString(),
        timezone: tz,
      });
      if (interviewerId) params.set("interviewerId", interviewerId);
      const data = await apiRequest<{ provider: string; slots: Slot[] }>(`/api/v1/interviews/availability?${params.toString()}`);
      setSlots(data.slots.slice(0, 8));
      setSlotProvider(data.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load availability");
    } finally {
      setBusy(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy("submit");
    try {
      const interview = await apiRequest<{ id: string }>("/api/v1/interviews", {
        method: "POST",
        body: {
          applicationId,
          interviewerId,
          interviewType,
          scheduledStart: new Date(scheduledStart).toISOString(),
          scheduledEnd: new Date(scheduledEnd).toISOString(),
          timezone,
          meetingUrl: meetingUrl.trim() || null,
        },
      });
      router.push(`/interviews/${interview.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to schedule interview");
      setBusy(null);
    }
  }

  if (applications.length === 0 || interviewers.length === 0) {
    return (
      <Alert variant="warning">
        Scheduling requires at least one active application and one active internal staff member.{" "}
        <Link href="/applications" className="underline">View applications</Link>.
      </Alert>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Schedule an interview</CardTitle>
        <p className="text-xs text-muted-foreground">
          Scheduling creates the interview record and triggers a workflow that requests approval for the calendar event and candidate invitation. No invitation is sent without approval.
        </p>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Application" htmlFor="iv-app">
              <Select id="iv-app" value={applicationId} onChange={(e) => setApplicationId(e.target.value)} required>
                {applications.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </Select>
            </Field>
            <Field label="Interviewer" htmlFor="iv-interviewer">
              <Select id="iv-interviewer" value={interviewerId} onChange={(e) => setInterviewerId(e.target.value)} required>
                {interviewers.map((m) => <option key={m.id} value={m.id}>{m.fullName} ({m.role.replace("_", " ")})</option>)}
              </Select>
            </Field>
            <Field label="Interview type" htmlFor="iv-type">
              <Select id="iv-type" value={interviewType} onChange={(e) => setInterviewType(e.target.value)}>
                <option value="screening">Screening</option>
                <option value="technical">Technical</option>
                <option value="behavioral">Behavioral</option>
                <option value="hiring_manager">Hiring manager</option>
                <option value="panel">Panel</option>
                <option value="final">Final</option>
              </Select>
            </Field>
            <Field label="Timezone" htmlFor="iv-tz">
              <Input id="iv-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)} required />
            </Field>
            <Field label="Start" htmlFor="iv-start">
              <Input id="iv-start" type="datetime-local" value={scheduledStart} onChange={(e) => setScheduledStart(e.target.value)} required />
            </Field>
            <Field label="End" htmlFor="iv-end">
              <Input id="iv-end" type="datetime-local" value={scheduledEnd} onChange={(e) => setScheduledEnd(e.target.value)} required />
            </Field>
          </div>
          <Field label="Meeting URL (optional)" htmlFor="iv-url">
            <Input id="iv-url" type="url" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} placeholder="https://meet.example.com/…" />
          </Field>

          <div className="rounded-md border border-dashed border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={checkAvailability} disabled={busy === "availability"}>
                {busy === "availability" ? "Checking…" : "Check interviewer availability"}
              </Button>
              {slotProvider ? <span className="text-xs text-muted-foreground">Provider: {slotProvider}</span> : null}
            </div>
            {slots ? (
              slots.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">No free slots in the next 7 days for the selected interviewer.</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {slots.map((slot) => (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => {
                        setScheduledStart(toLocalInput(slot.start));
                        setScheduledEnd(toLocalInput(slot.end));
                      }}
                      className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                    >
                      {new Date(slot.start).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
                    </button>
                  ))}
                </div>
              )
            ) : null}
          </div>

          <Button type="submit" variant="primary" disabled={busy === "submit"}>
            {busy === "submit" ? "Scheduling…" : "Schedule interview"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function InterviewActions({
  interviewId,
  status,
  canSchedule,
  canFeedback,
}: {
  interviewId: string;
  status: string;
  canSchedule: boolean;
  canFeedback: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function post(kind: string, path: string, body: Record<string, unknown> = {}) {
    setBusy(kind);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(path, { method: "POST", body });
      if (kind === "feedback") {
        setMessage("Feedback submitted. The summary workflow has been queued.");
      } else if (kind === "questions") {
        setMessage("Interview question kit generated.");
      } else if (kind === "summarize") {
        setMessage("Feedback summarized.");
      } else {
        setMessage("Interview updated.");
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  async function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await post("feedback", `/api/v1/interviews/${interviewId}/feedback`, {
      rating: Number(form.get("rating")),
      feedback: String(form.get("feedback") ?? ""),
      strengths: String(form.get("strengths") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      concerns: String(form.get("concerns") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    });
    (event.target as HTMLFormElement).reset();
  }

  return (
    <div className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {canSchedule && status !== "cancelled" ? (
          <Button variant="outline" size="sm" onClick={() => { if (window.confirm("Cancel this interview?")) void post("cancel", `/api/v1/interviews/${interviewId}/cancel`); }} disabled={busy !== null}>
            {busy === "cancel" ? "Cancelling…" : "Cancel interview"}
          </Button>
        ) : null}
        {canFeedback ? (
          <>
            <Button variant="outline" size="sm" onClick={() => post("questions", `/api/v1/interviews/${interviewId}/ai/questions`)} disabled={busy !== null}>
              {busy === "questions" ? "Generating…" : "Generate question kit"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => post("summarize", `/api/v1/interviews/${interviewId}/ai/summarize`)} disabled={busy !== null}>
              {busy === "summarize" ? "Summarizing…" : "Summarize feedback"}
            </Button>
          </>
        ) : null}
      </div>

      {canFeedback && status !== "cancelled" ? (
        <form onSubmit={submitFeedback} className="space-y-3 rounded-md border border-border p-4">
          <h3 className="text-sm font-semibold">Submit interview feedback</h3>
          <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
            <Field label="Rating (1–5)" htmlFor="fb-rating">
              <Select id="fb-rating" name="rating" required defaultValue="4">
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            <Field label="Strengths (comma-separated)" htmlFor="fb-strengths">
              <Input id="fb-strengths" name="strengths" placeholder="Python depth, Communication" />
            </Field>
          </div>
          <Field label="Concerns (comma-separated)" htmlFor="fb-concerns">
            <Input id="fb-concerns" name="concerns" placeholder="System design depth" />
          </Field>
          <Field label="Feedback" htmlFor="fb-text">
            <Textarea id="fb-text" name="feedback" rows={3} required placeholder="Evidence-based observations from the interview…" />
          </Field>
          <Button type="submit" variant="primary" size="sm" disabled={busy === "feedback"}>
            {busy === "feedback" ? "Submitting…" : "Submit feedback"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
