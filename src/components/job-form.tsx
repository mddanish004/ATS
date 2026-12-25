"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Bot, Loader2, Save, Sparkles } from "lucide-react";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from "@/components/ui";
import { apiRequest, splitCommaList } from "@/lib/utils";

type FormState = {
  title: string;
  department: string;
  location: string;
  employmentType: string;
  workplaceType: string;
  hiringManagerId: string;
  openings: string;
  minExperience: string;
  maxExperience: string;
  salaryMin: string;
  salaryMax: string;
  deadline: string;
  description: string;
  responsibilities: string;
  requiredSkills: string;
  preferredSkills: string;
  educationRequirements: string;
};

export type JobFormInitial = Partial<FormState> & { id?: string; status?: string };

type AiSuggestion = {
  description: string;
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  educationRequirements: string[];
  minExperience: number | null;
  maxExperience: number | null;
  summary?: string;
  missingInformation: string[];
  wordingIssues: Array<{ phrase: string; issue: string; suggestion: string }>;
  evaluationCriteria?: Array<{ criterion: string; weight?: number | null; evidence_to_look_for: string }>;
};

export function JobForm({
  initial,
  hiringManagers,
  canEdit,
}: {
  initial?: JobFormInitial;
  hiringManagers: Array<{ id: string; fullName: string; role: string }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>({
    title: initial?.title ?? "",
    department: initial?.department ?? "",
    location: initial?.location ?? "",
    employmentType: initial?.employmentType ?? "full_time",
    workplaceType: initial?.workplaceType ?? "onsite",
    hiringManagerId: initial?.hiringManagerId ?? "",
    openings: initial?.openings ?? "1",
    minExperience: initial?.minExperience ?? "",
    maxExperience: initial?.maxExperience ?? "",
    salaryMin: initial?.salaryMin ?? "",
    salaryMax: initial?.salaryMax ?? "",
    deadline: initial?.deadline ?? "",
    description: initial?.description ?? "",
    responsibilities: initial?.responsibilities ?? "",
    requiredSkills: initial?.requiredSkills ?? "",
    preferredSkills: initial?.preferredSkills ?? "",
    educationRequirements: initial?.educationRequirements ?? "",
  });
  const [jobId, setJobId] = useState<string | null>(initial?.id ?? null);
  const [status, setStatus] = useState<string>(initial?.status ?? "draft");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiResult, setAiResult] = useState<AiSuggestion | null>(null);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function payload() {
    return {
      title: form.title.trim(),
      department: form.department.trim() || undefined,
      location: form.location.trim() || undefined,
      employmentType: form.employmentType,
      workplaceType: form.workplaceType,
      hiringManagerId: form.hiringManagerId || (jobId ? null : undefined),
      openings: Number(form.openings) || 1,
      minExperience: form.minExperience.trim() === "" ? (jobId ? null : undefined) : Number(form.minExperience),
      maxExperience: form.maxExperience.trim() === "" ? (jobId ? null : undefined) : Number(form.maxExperience),
      salaryMin: form.salaryMin.trim() === "" ? (jobId ? null : undefined) : Number(form.salaryMin),
      salaryMax: form.salaryMax.trim() === "" ? (jobId ? null : undefined) : Number(form.salaryMax),
      deadline: form.deadline ? `${form.deadline}T23:59:59.000Z` : jobId ? null : undefined,
      description: form.description,
      responsibilities: form.responsibilities.split("\n").map((s) => s.trim()).filter(Boolean),
      requiredSkills: splitCommaList(form.requiredSkills),
      preferredSkills: splitCommaList(form.preferredSkills),
      educationRequirements: splitCommaList(form.educationRequirements),
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit) return;
    setError(null);
    setMessage(null);
    setBusy("save");
    try {
      if (jobId) {
        await apiRequest(`/api/v1/jobs/${jobId}`, { method: "PATCH", body: payload() });
        setMessage("Job changes saved.");
        router.refresh();
      } else {
        const created = await apiRequest<{ id: string }>("/api/v1/jobs", { method: "POST", body: payload() });
        setJobId(created.id);
        setStatus("draft");
        setMessage("Draft created. You can now use AI assistance and publish when ready.");
        router.push(`/jobs/${created.id}`);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save job");
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    if (!jobId) return;
    setError(null);
    setBusy("publish");
    try {
      await apiRequest(`/api/v1/jobs/${jobId}`, { method: "PATCH", body: payload() });
      await apiRequest(`/api/v1/jobs/${jobId}/publish`, { method: "POST", body: {} });
      setStatus("published");
      setMessage("Job published and visible in the careers portal.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to publish job");
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    if (!jobId) return;
    if (!window.confirm("Close this job? It will be removed from the public careers portal.")) return;
    setError(null);
    setBusy("close");
    try {
      await apiRequest(`/api/v1/jobs/${jobId}/close`, { method: "POST", body: {} });
      setStatus("closed");
      setMessage("Job closed.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to close job");
    } finally {
      setBusy(null);
    }
  }

  async function generateWithAi() {
    if (!jobId) {
      setError("Save the job draft first, then generate an AI description suggestion.");
      return;
    }
    setError(null);
    setBusy("ai");
    try {
      const suggestion = await apiRequest<AiSuggestion>(`/api/v1/jobs/${jobId}/ai/generate-description`, {
        method: "POST",
        body: { prompt: aiPrompt.trim() || undefined, apply: false },
      });
      setAiResult(suggestion);
      setForm((prev) => ({
        ...prev,
        description: suggestion.description,
        responsibilities: suggestion.responsibilities.join("\n"),
        requiredSkills: suggestion.requiredSkills.join(", "),
        preferredSkills: suggestion.preferredSkills.join(", "),
        educationRequirements: suggestion.educationRequirements.join(", "),
        minExperience: suggestion.minExperience !== null ? String(suggestion.minExperience) : prev.minExperience,
        maxExperience: suggestion.maxExperience !== null ? String(suggestion.maxExperience) : prev.maxExperience,
      }));
      setMessage("AI suggestion loaded into the form for your review. Save to keep changes; nothing was published.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI generation failed");
    } finally {
      setBusy(null);
    }
  }

  async function analyzeWithAi() {
    if (!jobId) {
      setError("Save the job draft first, then analyze its requirements.");
      return;
    }
    setError(null);
    setBusy("analyze");
    try {
      const analysis = await apiRequest<AiSuggestion>(`/api/v1/jobs/${jobId}/ai/analyze`, { method: "POST", body: {} });
      setAiResult(analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI analysis failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}

      <form onSubmit={save} className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>Role details</CardTitle>
            <p className="text-xs text-muted-foreground">
              Drafts stay private. Publishing makes the job visible in the public careers portal.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Job title" htmlFor="job-title">
                <Input id="job-title" value={form.title} onChange={(e) => update("title", e.target.value)} required disabled={!canEdit} placeholder="e.g. Senior Python Developer" />
              </Field>
              <Field label="Department" htmlFor="job-dept">
                <Input id="job-dept" value={form.department} onChange={(e) => update("department", e.target.value)} disabled={!canEdit} placeholder="Engineering" />
              </Field>
              <Field label="Location" htmlFor="job-location">
                <Input id="job-location" value={form.location} onChange={(e) => update("location", e.target.value)} disabled={!canEdit} placeholder="Bengaluru, India" />
              </Field>
              <Field label="Hiring manager" htmlFor="job-hm">
                <Select id="job-hm" value={form.hiringManagerId} onChange={(e) => update("hiringManagerId", e.target.value)} disabled={!canEdit}>
                  <option value="">Unassigned</option>
                  {hiringManagers.map((m) => (
                    <option key={m.id} value={m.id}>{m.fullName} ({m.role.replace("_", " ")})</option>
                  ))}
                </Select>
              </Field>
              <Field label="Employment type" htmlFor="job-emp">
                <Select id="job-emp" value={form.employmentType} onChange={(e) => update("employmentType", e.target.value)} disabled={!canEdit}>
                  <option value="full_time">Full time</option>
                  <option value="part_time">Part time</option>
                  <option value="contract">Contract</option>
                  <option value="internship">Internship</option>
                  <option value="temporary">Temporary</option>
                </Select>
              </Field>
              <Field label="Workplace type" htmlFor="job-work">
                <Select id="job-work" value={form.workplaceType} onChange={(e) => update("workplaceType", e.target.value)} disabled={!canEdit}>
                  <option value="onsite">On-site</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="remote">Remote</option>
                </Select>
              </Field>
              <Field label="Openings" htmlFor="job-openings">
                <Input id="job-openings" type="number" min={1} max={500} value={form.openings} onChange={(e) => update("openings", e.target.value)} disabled={!canEdit} />
              </Field>
              <Field label="Application deadline" htmlFor="job-deadline">
                <Input id="job-deadline" type="date" value={form.deadline} onChange={(e) => update("deadline", e.target.value)} disabled={!canEdit} />
              </Field>
              <Field label="Minimum experience (years)" htmlFor="job-min-exp">
                <Input id="job-min-exp" type="number" min={0} max={50} step="0.5" value={form.minExperience} onChange={(e) => update("minExperience", e.target.value)} disabled={!canEdit} />
              </Field>
              <Field label="Maximum experience (years)" htmlFor="job-max-exp">
                <Input id="job-max-exp" type="number" min={0} max={50} step="0.5" value={form.maxExperience} onChange={(e) => update("maxExperience", e.target.value)} disabled={!canEdit} />
              </Field>
              <Field label="Salary minimum (annual, ₹)" htmlFor="job-sal-min">
                <Input id="job-sal-min" type="number" min={0} step="1000" value={form.salaryMin} onChange={(e) => update("salaryMin", e.target.value)} disabled={!canEdit} />
              </Field>
              <Field label="Salary maximum (annual, ₹)" htmlFor="job-sal-max">
                <Input id="job-sal-max" type="number" min={0} step="1000" value={form.salaryMax} onChange={(e) => update("salaryMax", e.target.value)} disabled={!canEdit} />
              </Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Description & requirements</CardTitle>
            <p className="text-xs text-muted-foreground">Required/preferred skills and education are comma-separated; responsibilities one per line.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Job description" htmlFor="job-description">
              <Textarea id="job-description" rows={6} value={form.description} onChange={(e) => update("description", e.target.value)} disabled={!canEdit} placeholder="Describe the role, team and impact…" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Responsibilities (one per line)" htmlFor="job-resp">
                <Textarea id="job-resp" rows={5} value={form.responsibilities} onChange={(e) => update("responsibilities", e.target.value)} disabled={!canEdit} />
              </Field>
              <div className="space-y-4">
                <Field label="Required skills" htmlFor="job-req">
                  <Textarea id="job-req" rows={2} value={form.requiredSkills} onChange={(e) => update("requiredSkills", e.target.value)} disabled={!canEdit} placeholder="Python, FastAPI, PostgreSQL" />
                </Field>
                <Field label="Preferred skills" htmlFor="job-pref">
                  <Textarea id="job-pref" rows={2} value={form.preferredSkills} onChange={(e) => update("preferredSkills", e.target.value)} disabled={!canEdit} placeholder="Docker, Redis" />
                </Field>
                <Field label="Education requirements" htmlFor="job-edu">
                  <Textarea id="job-edu" rows={2} value={form.educationRequirements} onChange={(e) => update("educationRequirements", e.target.value)} disabled={!canEdit} placeholder="Bachelor's degree or equivalent experience" />
                </Field>
              </div>
            </div>
          </CardContent>
        </Card>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={busy === "save"}>
              <Save className="h-4 w-4" /> {busy === "save" ? "Saving…" : jobId ? "Save changes" : "Create draft"}
            </Button>
            {jobId && status !== "published" && status !== "closed" ? (
              <Button type="button" variant="outline" onClick={publish} disabled={busy === "publish"}>
                {busy === "publish" ? "Publishing…" : "Publish job"}
              </Button>
            ) : null}
            {jobId && status === "published" ? (
              <Button type="button" variant="outline" onClick={close} disabled={busy === "close"}>
                {busy === "close" ? "Closing…" : "Close job"}
              </Button>
            ) : null}
            <span className="ml-auto">
              <Badge>{status.replace(/_/g, " ")}</Badge>
            </span>
          </div>
        ) : (
          <Alert variant="info">You have read-only access to this job. Recruiters and administrators can edit job details.</Alert>
        )}
      </form>

      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5"><Bot className="h-4 w-4" /> Job Description Intelligence</CardTitle>
            <p className="text-xs text-muted-foreground">
              AI drafts improve wording and surface requirement gaps. Generated content is never published automatically — review and save it yourself.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Recruiter instruction (optional)" htmlFor="job-ai-prompt" className="flex-1">
                <Input id="job-ai-prompt" value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="e.g. Emphasise API reliability and mentoring" />
              </Field>
              <div className="flex gap-2">
                <Button type="button" onClick={generateWithAi} disabled={busy === "ai" || !jobId}>
                  {busy === "ai" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate draft
                </Button>
                <Button type="button" variant="outline" onClick={analyzeWithAi} disabled={busy === "analyze" || !jobId}>
                  {busy === "analyze" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Analyze requirements
                </Button>
              </div>
            </div>
            {!jobId ? <p className="text-xs text-muted-foreground">Create the job draft first to enable AI assistance.</p> : null}
            {aiResult ? (
              <div className="space-y-3 rounded-md border border-border bg-muted/30 p-4 text-sm">
                {aiResult.summary ? <p className="font-medium">{aiResult.summary}</p> : null}
                {aiResult.missingInformation.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Missing information</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                      {aiResult.missingInformation.map((m, i) => <li key={i}>{m}</li>)}
                    </ul>
                  </div>
                ) : null}
                {aiResult.wordingIssues.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Wording flags</p>
                    <ul className="mt-1 space-y-1.5 text-sm">
                      {aiResult.wordingIssues.map((w, i) => (
                        <li key={i}><span className="font-medium">&ldquo;{w.phrase}&rdquo;</span> — {w.issue} <span className="text-muted-foreground">{w.suggestion}</span></li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {aiResult.evaluationCriteria && aiResult.evaluationCriteria.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Suggested evaluation criteria</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                      {aiResult.evaluationCriteria.slice(0, 8).map((c, i) => <li key={i}><span className="font-medium">{c.criterion}</span> — {c.evidence_to_look_for}</li>)}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
