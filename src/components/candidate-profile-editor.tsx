"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Upload } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Textarea } from "@/components/ui";
import { uploadResumeForCandidate } from "@/lib/client-upload";
import { apiRequest, formatBytes, formatDate, statusBadgeClass } from "@/lib/utils";

type ResumeRow = {
  id: string;
  originalFilename: string;
  parsingStatus: string;
  fileSize: number;
  createdAt: Date | string;
  errorMessage?: string | null;
};

export function CandidateProfileEditor({
  profile,
  resumes,
}: {
  profile: {
    id: string;
    organizationName: string;
    fullName: string;
    email: string;
    phone: string | null;
    location: string | null;
    headline: string | null;
    summary: string | null;
    skills: Array<{ name: string }>;
    consentStatus: boolean;
    consentVersion: string | null;
    consentedAt: Date | string | null;
  };
  resumes: ResumeRow[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    const form = new FormData(event.currentTarget);
    try {
      await apiRequest("/api/v1/candidate/profile", {
        method: "PATCH",
        body: {
          candidateId: profile.id,
          fullName: String(form.get("fullName") ?? "").trim(),
          phone: String(form.get("phone") ?? "").trim() || null,
          location: String(form.get("location") ?? "").trim() || null,
          headline: String(form.get("headline") ?? "").trim() || null,
          summary: String(form.get("summary") ?? "").trim() || null,
          skills: String(form.get("skills") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      setMessage("Profile updated.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update profile");
    } finally {
      setSaving(false);
    }
  }

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a PDF or DOCX file first.");
      return;
    }
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await uploadResumeForCandidate(profile.id, file);
      setMessage(`Resume uploaded (${res.status.replace(/_/g, " ")}). Parsing runs asynchronously.`);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function download(documentId: string) {
    setDownloadError(null);
    try {
      const res = await fetch(`/api/v1/candidate/resumes/${documentId}/download-url`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: { url?: string }; error?: { message?: string } };
      if (!res.ok || !json.data?.url) throw new Error(json.error?.message ?? "Download link unavailable");
      window.location.assign(json.data.url);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Unable to download resume");
    }
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" htmlFor={`name-${profile.id}`}>
            <Input id={`name-${profile.id}`} name="fullName" required defaultValue={profile.fullName} />
          </Field>
          <Field label="Email" htmlFor={`email-${profile.id}`} hint="Managed by your verified login">
            <Input id={`email-${profile.id}`} value={profile.email} readOnly disabled />
          </Field>
          <Field label="Phone" htmlFor={`phone-${profile.id}`}>
            <Input id={`phone-${profile.id}`} name="phone" defaultValue={profile.phone ?? ""} />
          </Field>
          <Field label="Location" htmlFor={`loc-${profile.id}`}>
            <Input id={`loc-${profile.id}`} name="location" defaultValue={profile.location ?? ""} />
          </Field>
        </div>
        <Field label="Headline" htmlFor={`headline-${profile.id}`}>
          <Input id={`headline-${profile.id}`} name="headline" defaultValue={profile.headline ?? ""} />
        </Field>
        <Field label="Summary" htmlFor={`summary-${profile.id}`}>
          <Textarea id={`summary-${profile.id}`} name="summary" rows={3} defaultValue={profile.summary ?? ""} />
        </Field>
        <Field label="Skills" htmlFor={`skills-${profile.id}`} hint="Comma-separated; parsed resume skills are updated automatically.">
          <Input id={`skills-${profile.id}`} name="skills" defaultValue={profile.skills.map((s) => s.name).join(", ")} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : "Save profile"}</Button>
          <span className="text-xs text-muted-foreground">
            {profile.consentStatus
              ? `Consent recorded (${profile.consentVersion ?? "v1"}${profile.consentedAt ? `, ${formatDate(profile.consentedAt)}` : ""})`
              : "Consent not yet recorded"}
          </span>
        </div>
      </form>

      <div className="space-y-2 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">Resumes</h3>
        {resumes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No resume uploaded for this organization yet.</p>
        ) : (
          <ul className="space-y-2">
            {resumes.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.originalFilename}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge className={statusBadgeClass(r.parsingStatus)}>{r.parsingStatus.replace(/_/g, " ")}</Badge>
                      {formatBytes(r.fileSize)} · {formatDate(r.createdAt)}
                    </span>
                    {r.errorMessage ? <span className="mt-1 block text-xs text-destructive">{r.errorMessage}</span> : null}
                  </span>
                </span>
                {r.parsingStatus !== "pending_upload" && r.parsingStatus !== "rejected" ? (
                  <Button size="sm" variant="outline" onClick={() => download(r.id)}>
                    <Download className="h-3.5 w-3.5" /> Download
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {downloadError ? <Alert variant="error">{downloadError}</Alert> : null}
        <div className="flex flex-wrap items-end gap-3 rounded-md border border-dashed border-border p-3">
          <Field label="Upload resume (PDF or DOCX, max 10 MB)" htmlFor={`upload-${profile.id}`} className="min-w-[220px] flex-1">
            <input
              ref={fileRef}
              id={`upload-${profile.id}`}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
          </Field>
          <Button type="button" onClick={upload} disabled={uploading}>
            <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : "Upload"}
          </Button>
        </div>
      </div>
    </div>
  );
}
