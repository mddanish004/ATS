"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bot, Download, Loader2, RefreshCw } from "lucide-react";
import { Button, Select } from "@/components/ui";
import { apiRequest, stageLabel } from "@/lib/utils";

const STAGES = [
  "applied", "screening", "interview", "offer", "hired",
  "resume_review", "recruiter_review", "hiring_manager_review",
  "technical_interview", "final_interview", "offer_pending",
  "rejected", "withdrawn",
];

export function CandidateAiActions({
  candidateId,
  latestApplicationId,
  canScreen,
}: {
  candidateId: string;
  latestApplicationId: string | null;
  canScreen: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "screen" | "match") {
    if (!latestApplicationId) return;
    setBusy(kind);
    setError(null);
    try {
      await apiRequest(`/api/v1/applications/${latestApplicationId}/${kind === "screen" ? "screen" : "match"}`, {
        method: "POST",
        body: {},
      });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {latestApplicationId && canScreen ? (
        <>
          <Button size="sm" variant="outline" onClick={() => run("screen")} disabled={busy !== null}>
            {busy === "screen" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />}
            {busy === "screen" ? "Generating…" : "Generate screening summary"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("match")} disabled={busy !== null}>
            {busy === "match" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {busy === "match" ? "Recalculating…" : "Recalculate match"}
          </Button>
        </>
      ) : null}
      <Link
        href={`/copilot?prompt=${encodeURIComponent("Summarize this candidate and list questions to verify")}&candidateId=${candidateId}${latestApplicationId ? `&applicationId=${latestApplicationId}` : ""}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted"
      >
        <Bot className="h-3.5 w-3.5" /> Ask Copilot about this candidate
      </Link>
      {error ? <span className="w-full text-xs text-destructive">{error}</span> : null}
    </div>
  );
}

export function CandidateStageMover({
  applications,
}: {
  applications: Array<{ id: string; jobTitle: string; currentStage: string; status: string }>;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function move(applicationId: string) {
    const newStage = selected[applicationId];
    if (!newStage) return;
    setBusy(applicationId);
    setError(null);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/transition`, {
        method: "POST",
        body: { newStage, reason: "Stage updated from candidate profile" },
      });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to move stage");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {applications.map((app) => (
        <div key={app.id} className="rounded-md border border-border p-3">
          <p className="text-sm font-medium">{app.jobTitle}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Current stage: {stageLabel(app.currentStage)} · {app.status}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Select
              aria-label={`New stage for ${app.jobTitle}`}
              className="h-8 max-w-[190px] text-xs"
              value={selected[app.id] ?? ""}
              onChange={(e) => setSelected((prev) => ({ ...prev, [app.id]: e.target.value }))}
            >
              <option value="">Move to stage…</option>
              {STAGES.filter((s) => s !== app.currentStage).map((s) => (
                <option key={s} value={s}>{stageLabel(s)}</option>
              ))}
            </Select>
            <Button size="sm" variant="outline" onClick={() => move(app.id)} disabled={!selected[app.id] || busy === app.id}>
              {busy === app.id ? "Moving…" : "Move"}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ResumeDownloadButton({ candidateId, documentId, label = "Download" }: { candidateId: string; documentId: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const data = await apiRequest<{ url: string }>(`/api/v1/candidates/${candidateId}/resume/${documentId}/download-url`);
      window.location.assign(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end">
      <Button size="sm" variant="outline" onClick={download} disabled={busy}>
        <Download className="h-3.5 w-3.5" /> {busy ? "Preparing…" : label}
      </Button>
      {error ? <span className="text-[11px] text-destructive">{error}</span> : null}
    </span>
  );
}
