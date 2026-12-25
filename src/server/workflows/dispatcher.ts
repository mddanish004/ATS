import "server-only";

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { start } from "workflow/api";
import { idempotencyKeys, outboxEvents, workflows, type OutboxEvent, type Workflow } from "@/db/schema";
import { withOrgTx, withSystemTx } from "@/server/db";
import { createWorkflowRecord, setWorkflowState } from "@/server/services/workflow-tracking";
import { applicationIntakeWorkflow } from "@/workflows/application-intake";
import { followupWorkflow } from "@/workflows/followup";
import { interviewWorkflow } from "@/workflows/interview";
import { interviewFeedbackWorkflow } from "@/workflows/interview-feedback";
import { jobIntelligenceWorkflow } from "@/workflows/job-intelligence";
import { resumeProcessingWorkflow } from "@/workflows/resume-processing";
import { stageChangeWorkflow } from "@/workflows/stage-change";

export const WORKFLOW_TYPES = [
  "application_intake",
  "resume_processing",
  "job_intelligence",
  "stage_change",
  "interview",
  "feedback_summary",
  "followup",
] as const;

export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

function str(value: unknown, name: string): string {
  if (typeof value !== "string" || !value) throw new Error(`Missing workflow input: ${name}`);
  return value;
}

export async function startWorkflowByType(workflow: Workflow): Promise<void> {
  const base = { workflowId: workflow.id, organizationId: workflow.organizationId };
  const payload = workflow.inputPayload;
  try {
    switch (workflow.workflowType as WorkflowType) {
      case "application_intake":
        await start(applicationIntakeWorkflow, [
          { ...base, applicationId: str(payload.applicationId, "applicationId") },
        ]);
        return;
      case "resume_processing":
        await start(resumeProcessingWorkflow, [
          { ...base, documentId: str(payload.documentId, "documentId") },
        ]);
        return;
      case "job_intelligence":
        await start(jobIntelligenceWorkflow, [
          {
            ...base,
            jobId: str(payload.jobId, "jobId"),
            trigger: str(payload.trigger ?? workflow.triggerType, "trigger"),
          },
        ]);
        return;
      case "stage_change":
        await start(stageChangeWorkflow, [
          { ...base, applicationId: str(payload.applicationId, "applicationId") },
        ]);
        return;
      case "interview":
        await start(interviewWorkflow, [
          {
            ...base,
            interviewId: str(payload.interviewId, "interviewId"),
            event: (payload.event === "rescheduled" ? "rescheduled" : "scheduled") as
              | "scheduled"
              | "rescheduled",
          },
        ]);
        return;
      case "feedback_summary":
        await start(interviewFeedbackWorkflow, [
          { ...base, interviewId: str(payload.interviewId, "interviewId") },
        ]);
        return;
      case "followup":
        await start(followupWorkflow, [
          {
            ...base,
            applicationId: str(payload.applicationId, "applicationId"),
            reason: str(payload.reason ?? "candidate follow-up", "reason"),
          },
        ]);
        return;
      default:
        throw new Error(`Unknown workflow type: ${workflow.workflowType}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start workflow";
    await setWorkflowState(workflow.organizationId, workflow.id, {
      status: "retry_scheduled",
      errorMessage: message.slice(0, 500),
    });
    throw err;
  }
}

/** Creates a workflow record and starts its durable Vercel Workflow run. */
export async function createAndStartWorkflow(
  organizationId: string,
  input: { workflowType: WorkflowType; triggerType: string; inputPayload: Record<string, unknown> },
): Promise<Workflow> {
  const workflow = await createWorkflowRecord(organizationId, input);
  try {
    await startWorkflowByType(workflow);
  } catch {
    // status already marked retry_scheduled; return record so UI/API can show it
  }
  return (await getWorkflow(organizationId, workflow.id)) ?? workflow;
}

async function getWorkflow(organizationId: string, workflowId: string): Promise<Workflow | null> {
  return withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(workflows)
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)))
      .limit(1);
    return row ?? null;
  });
}

export type OutboxWorkflowMapping = {
  workflowType: WorkflowType;
  triggerType: string;
  inputPayload: Record<string, unknown>;
};

/** Maps outbox events (identifiers only) to durable workflow definitions. */
export function mapOutboxEventToWorkflow(event: OutboxEvent): OutboxWorkflowMapping | null {
  switch (event.eventType) {
    case "application.submitted":
      return {
        workflowType: "application_intake",
        triggerType: event.eventType,
        inputPayload: { applicationId: event.entityId },
      };
    case "resume.uploaded":
      return {
        workflowType: "resume_processing",
        triggerType: event.eventType,
        inputPayload: { documentId: event.entityId },
      };
    case "job.created":
    case "job.published":
      return {
        workflowType: "job_intelligence",
        triggerType: event.eventType,
        inputPayload: { jobId: event.entityId, trigger: event.eventType },
      };
    case "application.stage_changed":
      return {
        workflowType: "stage_change",
        triggerType: event.eventType,
        inputPayload: { applicationId: event.entityId },
      };
    case "interview.scheduled":
    case "interview.rescheduled":
      return {
        workflowType: "interview",
        triggerType: event.eventType,
        inputPayload: {
          interviewId: event.entityId,
          event: event.eventType === "interview.rescheduled" ? "rescheduled" : "scheduled",
        },
      };
    case "interview.feedback_submitted":
      return {
        workflowType: "feedback_summary",
        triggerType: event.eventType,
        inputPayload: { interviewId: event.entityId },
      };
    case "candidate.followup_due":
      return {
        workflowType: "followup",
        triggerType: event.eventType,
        inputPayload: { applicationId: event.entityId, reason: "No candidate response within configured threshold" },
      };
    default:
      return null;
  }
}

/**
 * Transactional outbox dispatcher. Claims each event with an idempotency key,
 * starts the mapped durable workflow, then marks the event published. Safe to
 * call after commits and repeatedly from the daily cron.
 */
export async function dispatchOutbox(limit = 20): Promise<{ processed: number; failed: number }> {
  const events = await withSystemTx(async (tx) => {
    return tx
      .select()
      .from(outboxEvents)
      .where(isNull(outboxEvents.publishedAt))
      .orderBy(asc(outboxEvents.createdAt))
      .limit(limit);
  });

  let processed = 0;
  let failed = 0;

  for (const event of events) {
    const claimKey = `outbox:${event.id}`;
    const claim = await withOrgTx(event.organizationId, async (tx) => {
      const [inserted] = await tx
        .insert(idempotencyKeys)
        .values({ organizationId: event.organizationId, key: claimKey, actionType: "outbox_dispatch" })
        .onConflictDoNothing()
        .returning({ id: idempotencyKeys.id });
      if (!inserted) {
        // Another dispatcher already handled (or is handling) this event.
        await tx
          .update(outboxEvents)
          .set({ publishedAt: new Date() })
          .where(and(eq(outboxEvents.id, event.id), isNull(outboxEvents.publishedAt)));
        return { claimed: false };
      }
      await tx
        .update(outboxEvents)
        .set({ attempts: sql`${outboxEvents.attempts} + 1` })
        .where(eq(outboxEvents.id, event.id));
      return { claimed: true };
    });
    if (!claim.claimed) continue;

    try {
      const mapping = mapOutboxEventToWorkflow(event);
      if (mapping) {
        const workflow = await createWorkflowRecord(event.organizationId, mapping);
        await startWorkflowByType(workflow);
      }
      await withOrgTx(event.organizationId, async (tx) => {
        await tx
          .update(outboxEvents)
          .set({ publishedAt: new Date(), lastError: null })
          .where(eq(outboxEvents.id, event.id));
      });
      processed += 1;
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message : "Dispatch failed";
      await withOrgTx(event.organizationId, async (tx) => {
        await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.key, claimKey));
        await tx
          .update(outboxEvents)
          .set({ lastError: message.slice(0, 400) })
          .where(eq(outboxEvents.id, event.id));
      });
    }
  }

  return { processed, failed };
}
