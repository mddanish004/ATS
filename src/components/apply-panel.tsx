"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { CheckCircle2, FileText, Upload } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Textarea } from "@/components/ui";
import { uploadResumeForCandidate } from "@/lib/client-upload";
import { apiRequest, formatBytes, formatDate, statusBadgeClass } from "@/lib/utils";

type ResumeItem = {
  id: string;
  originalFilename: string;
  parsingStatus: string;
  fileSize: number;
  createdAt: Date | string;
};

export function ApplyPanel({
  job,
  signedIn,
  sessionName,
  profileId: initialProfileId,
  resumes: initialResumes,
  nextUrl,
}: {
  job: { id: string; title: string; organizationId: string; organizationName: string };
  signedIn: boolean;
  sessionName?: string;
  profileId: string | null;
  resumes: ResumeItem[];
  nextUrl: string;
}) {
  const [profileId, setProfileId] = useState<string | null>(initialProfileId);
  const [resumes, setResumes] = useState<ResumeItem[]>(initialResumes);
  const usable = useMemo(
    () => resumes.filter((r) => r.parsingStatus !== "pending_upload" && r.parsingStatus !== "rejected"),
    [resumes],
  );
  const [selectedResumeId, setSelectedResumeId] = useState<string | null>(usable[0]?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{ applicationId: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function createProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy("profile");
    const form = new FormData(event.currentTarget);
    if (!form.get("consent")) {
      setError("Consent to the privacy notice is required to create your candidate profile.");
      setBusy(null);
      return;
    }
    try {
      const candidate = await apiRequest<{ id: string }>("/api/v1/auth/candidate-profile", {
        method: "POST",
        body: {
          organizationId: job.organizationId,
          jobId: job.id,
          fullName: String(form.get("fullName") ?? "").trim(),
          phone: String(form.get("phone") ?? "").trim() || undefined,
          location: String(form.get("location") ?? "").trim() || undefined,
          headline: String(form.get("headline") ?? "").trim() || undefined,
          summary: String(form.get("summary") ?? "").trim() || undefined,
          consent: true,
          consentVersion: "v1",
        },
      });
      setProfileId(candidate.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create candidate profile");
    } finally {
      setBusy(null);
    }
  }

  async function uploadFile() {
    if (!profileId) return;
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a PDF or DOCX resume first.");
      return;
    }
    setError(null);
    setUploadStatus("Requesting a secure upload URL…");
    setBusy("upload");
    try {
      const result = await uploadResumeForCandidate(profileId, file);
      setUploadStatus("Uploaded and validated. Asynchronous parsing has been queued.");
      const newItem: ResumeItem = {
        id: result.documentId,
        originalFilename: file.name,
        parsingStatus: "uploaded",
        fileSize: file.size,
        createdAt: new Date().toISOString(),
      };
      setResumes((prev) => [newItem, ...prev]);
      setSelectedResumeId(result.documentId);
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      setUploadStatus(null);
      setError(err instanceof Error ? err.message : "Resume upload failed");
    } finally {
      setBusy(null);
    }
  }

  async function submitApplication() {
    if (!selectedResumeId) {
      setError("Select or upload a resume before submitting.");
      return;
    }
    setError(null);
    setBusy("submit");
    try {
      const app = await apiRequest<{ id: string }>("/api/v1/candidate/applications", {
        method: "POST",
        body: { jobId: job.id, resumeDocumentId: selectedResumeId },
      });
      setSubmitted({ applicationId: app.id });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit application");
    } finally {
      setBusy(null);
    }
  }

  if (!signedIn) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Sign in or create a candidate account to apply. You will confirm your profile, attach a resume and submit your
          application.
        </p>
        <div className="flex flex-col gap-2">
          <Link
            href={`/candidate/login?next=${encodeURIComponent(nextUrl)}`}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Sign in to apply
          </Link>
          <Link
            href="/candidate/register"
            className="inline-flex h-9 items-center justify-center rounded-md border border-border px-4 text-sm font-medium hover:bg-muted"
          >
            Create candidate account
          </Link>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="space-y-4" role="status">
        <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-5 w-5" /> Application submitted
        </div>
        <p className="text-sm text-muted-foreground">
          Your application for <span className="font-medium text-foreground">{job.title}</span> at {job.organizationName} was
          received. A confirmation email has been queued. Resume parsing, matching and screening run asynchronously — you
          can follow progress in your candidate portal.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/candidate/applications" className="inline-flex h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">
            View my applications
          </Link>
          <Link href="/candidate/dashboard" className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted">
            Candidate dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}

      {!profileId ? (
        <form onSubmit={createProfile} className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Step 1 · Confirm your profile</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Create your candidate profile for {job.organizationName}. Your account email is used automatically.
            </p>
          </div>
          <Field label="Full name" htmlFor="apply-name">
            <Input id="apply-name" name="fullName" required defaultValue={sessionName ?? ""} autoComplete="name" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Phone" htmlFor="apply-phone">
              <Input id="apply-phone" name="phone" autoComplete="tel" />
            </Field>
            <Field label="Location" htmlFor="apply-location">
              <Input id="apply-location" name="location" placeholder="City, Country" />
            </Field>
          </div>
          <Field label="Headline" htmlFor="apply-headline" hint="Optional">
            <Input id="apply-headline" name="headline" placeholder="e.g. Backend Engineer" />
          </Field>
          <Field label="Summary" htmlFor="apply-summary" hint="Optional">
            <Textarea id="apply-summary" name="summary" rows={2} />
          </Field>
          <label className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3 text-xs">
            <input type="checkbox" name="consent" className="mt-0.5 h-4 w-4" />
            <span>I consent to processing of my candidate data for this application (privacy policy v1).</span>
          </label>
          <Button type="submit" variant="primary" disabled={busy === "profile"}>
            {busy === "profile" ? "Saving…" : "Continue to resume"}
          </Button>
        </form>
      ) : (
        <>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Step 2 · Attach your resume</h3>
            <p className="text-xs text-muted-foreground">PDF or DOCX, up to 10 MB. Files upload directly to private storage.</p>
            {usable.length > 0 ? (
              <div className="space-y-2">
                {usable.map((resume) => (
                  <label
                    key={resume.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm ${
                      selectedResumeId === resume.id ? "border-foreground bg-muted/50" : "border-border bg-card"
                    }`}
                  >
                    <input
                      type="radio"
                      name="resume"
                      className="mt-1"
                      checked={selectedResumeId === resume.id}
                      onChange={() => setSelectedResumeId(resume.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        <FileText className="h-4 w-4 shrink-0" /> <span className="truncate">{resume.originalFilename}</span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge className={statusBadgeClass(resume.parsingStatus)}>{statusLabel(resume.parsingStatus)}</Badge>
                        {formatBytes(resume.fileSize)} · {formatDate(resume.createdAt)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No resume on file yet — upload one below.</p>
            )}
          </div>

          <div className="space-y-2 rounded-md border border-dashed border-border p-3">
            <Field label="Upload a new resume" htmlFor="apply-resume-file">
              <input
                ref={fileRef}
                id="apply-resume-file"
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
              />
            </Field>
            <Button type="button" size="sm" onClick={uploadFile} disabled={busy === "upload"}>
              <Upload className="h-3.5 w-3.5" /> {busy === "upload" ? "Uploading…" : "Upload resume"}
            </Button>
            {uploadStatus ? <p className="text-xs text-muted-foreground">{uploadStatus}</p> : null}
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">Step 3 · Submit application</h3>
            <p className="text-xs text-muted-foreground">
              By submitting, your profile and selected resume are shared with {job.organizationName} for this role.
            </p>
            <Button type="button" variant="primary" className="w-full" onClick={submitApplication} disabled={busy === "submit" || !selectedResumeId}>
              {busy === "submit" ? "Submitting…" : "Submit application"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function statusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

