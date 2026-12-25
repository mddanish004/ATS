"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GripVertical } from "lucide-react";
import { Alert, Badge, Select } from "@/components/ui";
import { apiRequest, formatDate, scoreBadgeClass, stageBadgeClass, stageLabel } from "@/lib/utils";

const CORE_STAGES = ["applied", "screening", "interview", "offer", "hired"];
const ALL_STAGE_OPTIONS = [
  "applied", "screening", "interview", "offer", "hired",
  "resume_review", "recruiter_review", "hiring_manager_review",
  "technical_interview", "final_interview", "offer_pending",
  "rejected", "withdrawn",
];

export type PipelineItem = {
  id: string;
  candidateId: string;
  candidateName: string;
  candidateHeadline: string | null;
  jobId: string;
  jobTitle: string;
  currentStage: string;
  status: string;
  appliedAt: string;
  overallScore: string | null;
};

export function PipelineBoard({ items: initialItems, canMove }: { items: PipelineItem[]; canMove: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const columns = Array.from(
    new Set([
      ...CORE_STAGES,
      ...items.map((i) => i.currentStage).filter((s) => !["rejected", "withdrawn"].includes(s)),
    ]),
  );
  columns.push("rejected", "withdrawn");

  async function move(applicationId: string, newStage: string) {
    const app = items.find((i) => i.id === applicationId);
    if (!app || app.currentStage === newStage) return;
    setBusyId(applicationId);
    setError(null);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/transition`, {
        method: "POST",
        body: { newStage, reason: "Stage updated from pipeline board" },
      });
      setItems((prev) => prev.map((i) => (i.id === applicationId ? { ...i, currentStage: newStage } : i)));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to move application");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {!canMove ? (
        <Alert variant="info">Hiring managers can review candidates and submit feedback; recruiters and administrators move applications between stages.</Alert>
      ) : null}
      <div className="flex gap-4 overflow-x-auto pb-3">
        {columns.map((stage) => {
          const stageItems = items.filter((i) => i.currentStage === stage);
          return (
            <div
              key={stage}
              onDragOver={(e) => {
                if (!canMove) return;
                e.preventDefault();
                setDragOver(stage);
              }}
              onDragLeave={() => setDragOver((prev) => (prev === stage ? null : prev))}
              onDrop={(e) => {
                if (!canMove) return;
                e.preventDefault();
                const id = dragId ?? e.dataTransfer.getData("text/plain");
                setDragOver(null);
                setDragId(null);
                if (id) void move(id, stage);
              }}
              className={`flex w-72 shrink-0 flex-col rounded-lg border bg-muted/20 ${
                dragOver === stage ? "border-foreground/50 bg-muted/60" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Badge className={stageBadgeClass(stage)}>{stageLabel(stage)}</Badge>
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{stageItems.length}</span>
              </div>
              <div className="flex min-h-[120px] flex-col gap-2 p-2.5">
                {stageItems.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                    {canMove ? "Drop candidate here" : "No candidates"}
                  </p>
                ) : (
                  stageItems.map((app) => (
                    <div
                      key={app.id}
                      draggable={canMove && busyId !== app.id}
                      onDragStart={(e) => {
                        setDragId(app.id);
                        e.dataTransfer.setData("text/plain", app.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setDragOver(null);
                      }}
                      className={`rounded-md border border-border bg-card p-3 shadow-sm ${canMove ? "cursor-grab active:cursor-grabbing" : ""} ${
                        busyId === app.id ? "opacity-60" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link href={`/candidates/${app.candidateId}`} className="text-sm font-medium hover:underline">
                          {app.candidateName}
                        </Link>
                        {canMove ? <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /> : null}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{app.jobTitle}</p>
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-xs">
                        <span className="text-muted-foreground">{formatDate(app.appliedAt)}</span>
                        {app.overallScore ? (
                          <Badge className={scoreBadgeClass(app.overallScore)}>Match {Number(app.overallScore).toFixed(0)}</Badge>
                        ) : (
                          <span className="text-muted-foreground">No match</span>
                        )}
                      </div>
                      {canMove ? (
                        <Select
                          aria-label={`Move ${app.candidateName} to another stage`}
                          className="mt-2.5 h-7 text-xs"
                          value=""
                          disabled={busyId === app.id}
                          onChange={(e) => {
                            if (e.target.value) void move(app.id, e.target.value);
                          }}
                        >
                          <option value="">Move to…</option>
                          {ALL_STAGE_OPTIONS.filter((s) => s !== app.currentStage).map((s) => (
                            <option key={s} value={s}>{stageLabel(s)}</option>
                          ))}
                        </Select>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
