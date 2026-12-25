import "server-only";

import { and, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  applications,
  approvalRequests,
  communications,
  interviews,
  jobs,
  organizations,
  outboxEvents,
  resumeDocuments,
  workflows,
} from "@/db/schema";
import { getStorageProvider } from "@/lib/storage";
import { withOrgTx, withSystemTx } from "@/server/db";
import { expireStaleApprovals } from "@/server/services/approvals-service";
import { notifyRecruiters } from "@/server/services/notification-service";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

async function listOrganizationIds(): Promise<string[]> {
  const rows = await withSystemTx(async (tx) => tx.select({ id: organizations.id }).from(organizations));
  return rows.map((r) => r.id);
}

/** Removes abandoned pending uploads older than 24 hours. */
async function cleanupPendingUploads(): Promise<number> {
  const orgIds = await listOrganizationIds();
  let removed = 0;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const storage = getStorageProvider();
  for (const orgId of orgIds) {
    const keys = await withOrgTx(orgId, async (tx) => {
      const rows = await tx
        .select({ id: resumeDocuments.id, objectKey: resumeDocuments.objectKey })
        .from(resumeDocuments)
        .where(
          and(
            eq(resumeDocuments.organizationId, orgId),
            eq(resumeDocuments.parsingStatus, "pending_upload"),
            lt(resumeDocuments.createdAt, cutoff),
          ),
        );
      for (const row of rows) {
        await tx.delete(resumeDocuments).where(eq(resumeDocuments.id, row.id));
      }
      return rows.map((r) => r.objectKey);
    });
    for (const key of keys) {
      await storage.remove(key).catch(() => undefined);
      removed += 1;
    }
  }
  return removed;
}

/** Marks stale in-flight workflows as failed so they are visible and retryable. */
async function reconcileStuckWorkflows(): Promise<number> {
  const orgIds = await listOrganizationIds();
  let failed = 0;
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  for (const orgId of orgIds) {
    failed += await withOrgTx(orgId, async (tx) => {
      const rows = await tx
        .update(workflows)
        .set({
          status: "failed",
          errorMessage: "Workflow did not progress within the reconciliation window",
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workflows.organizationId, orgId),
            inArray(workflows.status, ["pending", "retry_scheduled", "running"]),
            lt(workflows.updatedAt, cutoff),
          ),
        )
        .returning({ id: workflows.id });
      return rows.length;
    });
  }
  return failed;
}

/**
 * Trigger 7: detects candidates with no recent outbound communication and
 * queues at most one follow-up workflow per application within the threshold.
 */
async function queueCandidateFollowups(): Promise<number> {
  const orgIds = await listOrganizationIds();
  let queued = 0;
  for (const orgId of orgIds) {
    queued += await withOrgTx(orgId, async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const hours = org?.settings?.followUp?.recruiterFollowUpHours ?? 72;
      const cutoff = new Date(Date.now() - Math.max(24, hours) * 60 * 60 * 1000);

      // Active applications older than threshold, with no recent outbound communication.
      const candidatesForFollowup = await tx.execute(sql`
        select a.id, a.candidate_id, a.job_id
        from applications a
        join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
        where a.organization_id = ${orgId}
          and a.status = 'active'
          and a.applied_at < ${cutoff}
          and not exists (
            select 1 from communications c
            where c.organization_id = a.organization_id
              and c.application_id = a.id
              and c.direction = 'outbound'
              and c.status = 'sent'
              and c.created_at > ${cutoff}
          )
          and (
            select count(*) from communications c
            where c.organization_id = a.organization_id
              and c.application_id = a.id
              and c.direction = 'outbound'
              and c.status = 'sent'
          ) < 3
          and not exists (
            select 1 from approval_requests ar
            where ar.organization_id = a.organization_id
              and ar.action_type = 'SEND_EMAIL'
              and ar.status in ('pending','approved','executing')
              and ar.action_payload->>'applicationId' = a.id::text
          )
          and not exists (
            select 1 from workflows w
            where w.organization_id = a.organization_id
              and w.workflow_type = 'followup'
              and w.status in ('pending','running','waiting_approval')
              and w.input_payload->>'applicationId' = a.id::text
          )
          and not exists (
            select 1 from outbox_events oe
            where oe.organization_id = a.organization_id
              and oe.event_type = 'candidate.followup_due'
              and oe.entity_id = a.id
              and oe.published_at is null
          )
        limit 25
      `);
      const rows = candidatesForFollowup.rows as Array<{ id: string }>;
      for (const row of rows) {
        await enqueueOutbox(tx, {
          organizationId: orgId,
          eventType: OUTBOX_EVENTS.candidateFollowupDue,
          entityType: "application",
          entityId: row.id,
        });
      }
      return rows.length;
    });
  }
  return queued;
}

/** Internal notifications for interviews starting within 24 hours. */
async function notifyUpcomingInterviews(): Promise<number> {
  const orgIds = await listOrganizationIds();
  let notified = 0;
  for (const orgId of orgIds) {
    const upcoming = await withOrgTx(orgId, async (tx) => {
      const rows = await tx
        .select({
          id: interviews.id,
          applicationId: interviews.applicationId,
          interviewerId: interviews.interviewerId,
          scheduledStart: interviews.scheduledStart,
          interviewType: interviews.interviewType,
          jobTitle: jobs.title,
          jobHiringManagerId: jobs.hiringManagerId,
        })
        .from(interviews)
        .innerJoin(applications, and(eq(applications.organizationId, interviews.organizationId), eq(applications.id, interviews.applicationId)))
        .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
        .where(
          and(
            eq(interviews.organizationId, orgId),
            eq(interviews.status, "scheduled"),
            sql`${interviews.scheduledStart} >= now()`,
            sql`${interviews.scheduledStart} <= now() + interval '24 hours'`,
          ),
        )
        .limit(20);
      return rows;
    });
    for (const row of upcoming) {
      const already = await withOrgTx(orgId, async (tx) => {
        const rows = await tx
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.organizationId, orgId),
              eq(outboxEvents.eventType, "internal.interview_reminder"),
              eq(outboxEvents.entityId, row.id),
            ),
          )
          .limit(1);
        return rows.length > 0;
      });
      if (already) continue;
      await notifyRecruiters(orgId, {
        title: `Upcoming interview: ${row.jobTitle}`,
        message: `A ${row.interviewType.replace(/_/g, " ")} interview is scheduled within 24 hours (${new Date(row.scheduledStart).toUTCString()}).`,
        notificationType: "interview_reminder",
        hiringManagerId: row.jobHiringManagerId,
        relatedEntityType: "interview",
        relatedEntityId: row.id,
      });
      await withOrgTx(orgId, async (tx) => {
        await tx.insert(outboxEvents).values({
          organizationId: orgId,
          eventType: "internal.interview_reminder",
          entityType: "interview",
          entityId: row.id,
          publishedAt: new Date(),
        });
      });
      notified += 1;
    }
  }
  return notified;
}

/** Cancels stale pending approvals that somehow missed expiry reconciliation. */
async function cancelOrphanedWorkflowApprovals(): Promise<number> {
  const orgIds = await listOrganizationIds();
  let cancelled = 0;
  for (const orgId of orgIds) {
    cancelled += await withOrgTx(orgId, async (tx) => {
      const rows = await tx
        .update(approvalRequests)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(
          and(
            eq(approvalRequests.organizationId, orgId),
            eq(approvalRequests.status, "pending"),
            sql`${approvalRequests.workflowId} is not null`,
            sql`not exists (
              select 1 from workflows w
              where w.organization_id = ${orgId}
                and w.id = ${approvalRequests.workflowId}
                and w.status in ('waiting_approval','running','pending')
            )`,
          ),
        )
        .returning({ id: approvalRequests.id });
      return rows.length;
    });
  }
  return cancelled;
}

export type DailyMaintenanceSummary = {
  outboxDispatched: number;
  outboxFailed: number;
  approvalsExpired: number;
  pendingUploadsCleaned: number;
  stuckWorkflowsFailed: number;
  followupsQueued: number;
  upcomingInterviewsNotified: number;
  orphanedApprovalsCancelled: number;
  startedAt: string;
  completedAt: string;
};

/**
 * Daily cron maintenance: dispatch missed outbox events, expire approvals,
 * clean abandoned uploads, reconcile stuck workflows, queue bounded follow-ups
 * and notify about upcoming interviews. Idempotent; safe to run repeatedly.
 */
export async function runDailyMaintenance(): Promise<DailyMaintenanceSummary> {
  const startedAt = new Date().toISOString();

  // Dispatch in batches; workflows started by events may enqueue more events.
  let outboxDispatched = 0;
  let outboxFailed = 0;
  for (let i = 0; i < 5; i += 1) {
    const result = await dispatchOutbox(50);
    outboxDispatched += result.processed;
    outboxFailed += result.failed;
    if (result.processed === 0) break;
  }

  const { expired } = await expireStaleApprovals();
  const orphanedApprovalsCancelled = await cancelOrphanedWorkflowApprovals();
  const pendingUploadsCleaned = await cleanupPendingUploads();
  const stuckWorkflowsFailed = await reconcileStuckWorkflows();
  const followupsQueued = await queueCandidateFollowups();
  const upcomingInterviewsNotified = await notifyUpcomingInterviews();

  // Dispatch any follow-up events just queued.
  if (followupsQueued > 0) {
    const result = await dispatchOutbox(50);
    outboxDispatched += result.processed;
    outboxFailed += result.failed;
  }

  // Cleanup old read notifications (best effort, retention-friendly).
  const orgIds = await listOrganizationIds();
  for (const orgId of orgIds) {
    await withOrgTx(orgId, async (tx) => {
      await tx.execute(sql`
        delete from notifications
        where organization_id = ${orgId}
          and created_at < now() - interval '90 days'
          and is_read = true
      `);
    });
  }

  void isNull;
  void ne;

  return {
    outboxDispatched,
    outboxFailed,
    approvalsExpired: expired,
    pendingUploadsCleaned,
    stuckWorkflowsFailed,
    followupsQueued,
    upcomingInterviewsNotified,
    orphanedApprovalsCancelled,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}
