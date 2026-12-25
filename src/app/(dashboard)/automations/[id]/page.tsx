import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { WorkflowActions } from "@/components/workflow-actions";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { isAppError } from "@/lib/errors";
import { getWorkflowDetails } from "@/server/services/workflow-service";
import { formatDateTime, stageLabel, statusBadgeClass } from "@/lib/utils";

export default async function WorkflowDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffPage("manage_workflows");
  const { id } = await params;
  let details;
  try {
    details = await getWorkflowDetails(staff, id);
  } catch (err) {
    if (isAppError(err) && err.code === "RESOURCE_NOT_FOUND") notFound();
    throw err;
  }
  const wf = details.workflow;

  return (
    <>
      <Link href="/automations" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Automations
      </Link>
      <PageHeader
        title={`${stageLabel(wf.workflowType)} workflow`}
        description={`Triggered by ${wf.triggerType.replace(/[._]/g, " ")} · Workflow ${wf.id}`}
        actions={<Badge className={statusBadgeClass(wf.status)}>{wf.status.replace(/_/g, " ")}</Badge>}
      />

      {wf.errorMessage ? <Alert variant="error" title="Workflow error">{wf.errorMessage}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Steps ({details.steps.length})</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {details.steps.length === 0 ? (
                <p className="text-sm text-muted-foreground">No steps have been recorded yet.</p>
              ) : (
                details.steps.map((step) => (
                  <div key={step.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{step.stepName}</span>
                      <Badge className={statusBadgeClass(step.status)}>{step.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatDateTime(step.startedAt ?? step.createdAt)}{step.completedAt ? ` → ${formatDateTime(step.completedAt)}` : ""}
                      {step.agentName ? ` · Agent ${step.agentName}` : ""}
                    </p>
                    {step.errorMessage ? <p className="mt-1 text-xs text-destructive">{step.errorMessage}</p> : null}
                    {step.outputPayload && Object.keys(step.outputPayload).length > 0 ? (
                      <pre className="mt-2 max-h-40 overflow-auto rounded bg-muted/50 p-2 text-[11px] whitespace-pre-wrap break-words">
                        {JSON.stringify(step.outputPayload, null, 2)}
                      </pre>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Agent executions ({details.executions.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2.5">
              {details.executions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No agent executions linked to this workflow.</p>
              ) : (
                details.executions.map((exec) => (
                  <div key={exec.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{exec.agentName.replace(/_/g, " ")}</span>
                      <Badge className={statusBadgeClass(exec.status)}>{exec.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Model {exec.modelName ?? "—"} · {exec.latencyMs ? `${exec.latencyMs} ms` : "timing pending"} · {formatDateTime(exec.startedAt)}
                    </p>
                    {exec.outputSummary ? <p className="mt-1.5 text-xs">{exec.outputSummary}</p> : null}
                    {exec.errorMessage ? <p className="mt-1 text-xs text-destructive">{exec.errorMessage}</p> : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Controls</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <WorkflowActions workflowId={wf.id} status={wf.status} />
              <dl className="space-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
                <div>Created {formatDateTime(wf.createdAt)}</div>
                <div>Started {formatDateTime(wf.startedAt)}</div>
                <div>Completed {formatDateTime(wf.completedAt)}</div>
                <div>Retries {wf.retryCount}</div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Workflow input (identifiers only)</CardTitle></CardHeader>
            <CardContent>
              <pre className="max-h-52 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">
                {JSON.stringify(wf.inputPayload, null, 2)}
              </pre>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Workflow output</CardTitle></CardHeader>
            <CardContent>
              <pre className="max-h-52 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">
                {JSON.stringify(wf.outputPayload, null, 2)}
              </pre>
            </CardContent>
          </Card>

          {details.approvals.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Approvals ({details.approvals.length})</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {details.approvals.map((a) => (
                  <Link key={a.id} href="/approvals" className="block rounded-md border border-border p-3 text-sm hover:bg-muted/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{a.actionType.replace(/_/g, " ")}</span>
                      <Badge className={statusBadgeClass(a.status)}>{a.status}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">Expires {formatDateTime(a.expiresAt)}</p>
                  </Link>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
