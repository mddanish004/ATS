import type { Tx } from "@/server/db";
import { auditLogs } from "@/db/schema";

export type AuditInput = {
  organizationId: string;
  userId?: string | null;
  actorType?: "user" | "agent" | "system" | "candidate";
  action: string;
  entityType: string;
  entityId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  ipAddress?: string | null;
};

/** Append-only audit record written inside the caller's tenant transaction. */
export async function recordAudit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    userId: input.userId ?? null,
    actorType: input.actorType ?? "user",
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    oldValues: input.oldValues ?? null,
    newValues: input.newValues ?? null,
    ipAddress: input.ipAddress ?? null,
  });
}

export const AUDIT = {
  orgCreated: "organization.created",
  invitationCreated: "invitation.created",
  invitationAccepted: "invitation.accepted",
  userRoleChanged: "user.role_changed",
  userDeactivated: "user.deactivated",
  accessDenied: "access.denied",
  jobCreated: "job.created",
  jobUpdated: "job.updated",
  jobPublished: "job.published",
  jobClosed: "job.closed",
  candidateCreated: "candidate.created",
  candidateUpdated: "candidate.updated",
  resumeUploaded: "resume.uploaded",
  resumeParsed: "resume.parsed",
  applicationSubmitted: "application.submitted",
  stageChanged: "application.stage_changed",
  applicationWithdrawn: "application.withdrawn",
  interviewScheduled: "interview.scheduled",
  interviewCancelled: "interview.cancelled",
  feedbackSubmitted: "interview_feedback.submitted",
  matchGenerated: "match.generated",
  approvalRequested: "approval.requested",
  approvalApproved: "approval.approved",
  approvalRejected: "approval.rejected",
  approvalExecuted: "approval.executed",
  workflowStarted: "workflow.started",
  workflowCompleted: "workflow.completed",
  workflowFailed: "workflow.failed",
  workflowCancelled: "workflow.cancelled",
  communicationSent: "communication.sent",
  integrationConnected: "integration.connected",
  integrationDisconnected: "integration.disconnected",
  smtpConfigured: "integration.smtp_configured",
  copilotMessage: "copilot.message",
} as const;
