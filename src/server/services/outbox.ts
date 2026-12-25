import { outboxEvents } from "@/db/schema";
import type { Tx } from "@/server/db";

export const OUTBOX_EVENTS = {
  applicationSubmitted: "application.submitted",
  resumeUploaded: "resume.uploaded",
  resumeParsed: "resume.parsed",
  jobCreated: "job.created",
  jobPublished: "job.published",
  applicationStageChanged: "application.stage_changed",
  interviewScheduled: "interview.scheduled",
  interviewRescheduled: "interview.rescheduled",
  interviewFeedbackSubmitted: "interview.feedback_submitted",
  candidateFollowupDue: "candidate.followup_due",
  workflowStarted: "workflow.started",
  workflowCompleted: "workflow.completed",
  approvalRequested: "approval.requested",
  approvalCompleted: "approval.completed",
} as const;

export type OutboxEventType = (typeof OUTBOX_EVENTS)[keyof typeof OUTBOX_EVENTS];

/**
 * Enqueues an identifier-only outbox event in the caller's transaction.
 * No personal data is stored in outbox_events.
 */
export async function enqueueOutbox(
  tx: Tx,
  input: {
    organizationId: string;
    eventType: OutboxEventType;
    entityType: string;
    entityId: string;
  },
): Promise<string> {
  const [row] = await tx
    .insert(outboxEvents)
    .values({
      organizationId: input.organizationId,
      eventType: input.eventType,
      entityType: input.entityType,
      entityId: input.entityId,
    })
    .returning({ id: outboxEvents.id });
  if (!row) throw new Error("Failed to enqueue outbox event");
  return row.id;
}
