import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { resumeHook } from "workflow/api";
import { z } from "zod";
import {
  ALL_STAGES,
  applications,
  applicationStageHistory,
  approvalRequests,
  candidates,
  communications,
  idempotencyKeys,
  interviews,
  jobs,
  organizations,
  outboxEvents,
  resumeDocuments,
  users,
  workflows,
  type ApprovalRequest,
  type StaffRole,
  type Stage,
} from "@/db/schema";
import { approvalHookToken } from "@/lib/approval-token";
import { payloadHash } from "@/lib/crypto";
import { errors } from "@/lib/errors";
import { getCalendarProviderForOrg } from "@/lib/calendar/providers";
import { getStorageProvider } from "@/lib/storage";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withOrgTx, withSystemTx, type Tx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";
import { sendCommunication } from "@/server/services/communication-service";
import { candidateUpdateSchema } from "@/server/services/candidates-service";
import { jobUpdateSchema } from "@/server/services/jobs-service";
import { interviewCreateSchema } from "@/server/services/interview-service";

export const APPROVAL_ACTIONS = [
  "SEND_EMAIL",
  "APPLY_JOB_REQUIREMENTS",
  "SCHEDULE_INTERVIEW",
  "CHANGE_APPLICATION_STAGE",
  "UPDATE_CANDIDATE_PROFILE",
  "CREATE_CALENDAR_EVENT",
  "SHARE_DOCUMENT",
] as const;

export type ApprovalActionType = (typeof APPROVAL_ACTIONS)[number];

export type CreateApprovalInput = {
  organizationId: string;
  workflowId?: string | null;
  actionType: ApprovalActionType;
  payload: Record<string, unknown>;
  requestedBy?: string | null;
  expiresInHours?: number;
};

/** Creates an approval request inside the caller's transaction. Payload is hashed. */
export async function createApprovalRequestTx(tx: Tx, input: CreateApprovalInput): Promise<ApprovalRequest> {
  const hash = payloadHash(input.payload);
  const expiresAt = new Date(Date.now() + (input.expiresInHours ?? 72) * 60 * 60 * 1000);
  const [row] = await tx
    .insert(approvalRequests)
    .values({
      organizationId: input.organizationId,
      workflowId: input.workflowId ?? null,
      actionType: input.actionType,
      actionPayload: input.payload,
      payloadHash: hash,
      status: "pending",
      requestedBy: input.requestedBy ?? null,
      expiresAt,
    })
    .returning();
  if (!row) throw errors.internal("Failed to create approval request");
  await recordAudit(tx, {
    organizationId: input.organizationId,
    userId: input.requestedBy ?? null,
    actorType: "agent",
    action: AUDIT.approvalRequested,
    entityType: "approval_request",
    entityId: row.id,
    newValues: { actionType: input.actionType, workflowId: input.workflowId ?? null },
  });
  await enqueueOutbox(tx, {
    organizationId: input.organizationId,
    eventType: OUTBOX_EVENTS.approvalRequested,
    entityType: "approval_request",
    entityId: row.id,
  });
  return row;
}

export async function createApprovalRequest(input: CreateApprovalInput): Promise<ApprovalRequest> {
  return withOrgTx(input.organizationId, async (tx) => createApprovalRequestTx(tx, input));
}

const approvalListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["pending", "approved", "rejected", "executing", "executed", "expired", "cancelled", "all"]).default("all"),
  actionType: z.string().trim().max(80).optional(),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;
export { approvalListQuerySchema };

export async function listApprovals(staff: StaffContext, query: ApprovalListQuery) {
  assertCan(staff.role, "decide_approvals");
  return withOrgTx(staff.organizationId, async (tx) => {
    const requester = alias(users, "requester");
    const approver = alias(users, "approver");
    const conditions = [eq(approvalRequests.organizationId, staff.organizationId)];
    if (query.status !== "all") conditions.push(eq(approvalRequests.status, query.status));
    if (query.actionType) conditions.push(eq(approvalRequests.actionType, query.actionType));
    const where = and(...conditions);
    const [countRow] = await tx.select({ n: sql<number>`count(*)::int` }).from(approvalRequests).where(where);
    const rows = await tx
      .select({
        id: approvalRequests.id,
        workflowId: approvalRequests.workflowId,
        actionType: approvalRequests.actionType,
        actionPayload: approvalRequests.actionPayload,
        status: approvalRequests.status,
        requestedBy: approvalRequests.requestedBy,
        requesterName: requester.fullName,
        approvedBy: approvalRequests.approvedBy,
        approverName: approver.fullName,
        approvedAt: approvalRequests.approvedAt,
        expiresAt: approvalRequests.expiresAt,
        executedAt: approvalRequests.executedAt,
        executionResult: approvalRequests.executionResult,
        createdAt: approvalRequests.createdAt,
      })
      .from(approvalRequests)
      .leftJoin(requester, and(eq(requester.organizationId, approvalRequests.organizationId), eq(requester.id, approvalRequests.requestedBy)))
      .leftJoin(approver, and(eq(approver.organizationId, approvalRequests.organizationId), eq(approver.id, approvalRequests.approvedBy)))
      .where(where)
      .orderBy(desc(approvalRequests.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const total = countRow?.n ?? 0;
    return { items: rows, page: query.page, pageSize: query.pageSize, total, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  });
}

export async function getApproval(staff: StaffContext, approvalId: string) {
  assertCan(staff.role, "decide_approvals");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.organizationId, staff.organizationId), eq(approvalRequests.id, approvalId)))
      .limit(1);
    if (!row) throw errors.notFound("Approval request");
    return row;
  });
}

async function resumeApprovalHook(approvalId: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await resumeHook(approvalHookToken(approvalId), payload);
    return true;
  } catch {
    return false;
  }
}

export type ApprovalDecisionResult = {
  approval: ApprovalRequest;
  executed: boolean;
  executionResult?: Record<string, unknown> | null;
  pendingExecution?: boolean;
};

export async function decideApproval(
  staff: StaffContext,
  approvalId: string,
  decision: "approve" | "reject",
  reason?: string,
): Promise<ApprovalDecisionResult> {
  assertCan(staff.role, "decide_approvals");
  const now = new Date();

  const decided = await withOrgTx(staff.organizationId, async (tx) => {
    const [approval] = await tx
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.organizationId, staff.organizationId), eq(approvalRequests.id, approvalId)))
      .limit(1);
    if (!approval) throw errors.notFound("Approval request");
    if (approval.status !== "pending") throw errors.approvalAlreadyDecided();
    if (approval.expiresAt.getTime() < now.getTime()) {
      await tx
        .update(approvalRequests)
        .set({ status: "expired", updatedAt: now })
        .where(eq(approvalRequests.id, approval.id));
      await recordAudit(tx, {
        organizationId: staff.organizationId,
        userId: staff.userId,
        action: "approval.expired",
        entityType: "approval_request",
        entityId: approval.id,
      });
      throw errors.approvalExpired();
    }
    if (payloadHash(approval.actionPayload) !== approval.payloadHash) {
      throw errors.payloadHashMismatch();
    }

    if (decision === "reject") {
      const [updated] = await tx
        .update(approvalRequests)
        .set({ status: "rejected", approvedBy: staff.userId, approvedAt: now, updatedAt: now })
        .where(and(eq(approvalRequests.id, approval.id), eq(approvalRequests.status, "pending")))
        .returning();
      if (!updated) throw errors.approvalAlreadyDecided();
      if (approval.workflowId) {
        await tx
          .update(workflows)
          .set({ status: "cancelled", completedAt: now, updatedAt: now })
          .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, approval.workflowId)));
      }
      await recordAudit(tx, {
        organizationId: staff.organizationId,
        userId: staff.userId,
        action: AUDIT.approvalRejected,
        entityType: "approval_request",
        entityId: approval.id,
        newValues: { reason: reason ?? null, actionType: approval.actionType },
      });
      return { approval: updated, rejected: true as const };
    }

    const [updated] = await tx
      .update(approvalRequests)
      .set({ status: "approved", approvedBy: staff.userId, approvedAt: now, updatedAt: now })
      .where(and(eq(approvalRequests.id, approval.id), eq(approvalRequests.status, "pending")))
      .returning();
    if (!updated) throw errors.approvalAlreadyDecided();
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.approvalApproved,
      entityType: "approval_request",
      entityId: approval.id,
      newValues: { actionType: approval.actionType },
    });
    return { approval: updated, rejected: false as const };
  });

  if (decided.rejected) {
    await resumeApprovalHook(approvalId, { approved: false, rejectedBy: staff.userId, reason: reason ?? null });
    return { approval: decided.approval, executed: false };
  }

  const approval = decided.approval;
  if (approval.workflowId) {
    const resumed = await resumeApprovalHook(approvalId, { approved: true, approvedBy: staff.userId });
    if (resumed) {
      return { approval, executed: false, pendingExecution: true };
    }
  }

  const result = await executeApprovedAction(staff.organizationId, approvalId, staff.userId);
  if (approval.workflowId) {
    const workflowId = approval.workflowId;
    // No workflow hook was waiting (e.g., seeded or recovered approval): reconcile workflow state.
    await withOrgTx(staff.organizationId, async (tx) => {
      await tx
        .update(workflows)
        .set({
          status: "completed",
          currentStep: "completed",
          completedAt: new Date(),
          updatedAt: new Date(),
          outputPayload: { approvalId, executed: true },
        })
        .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, workflowId), inArray(workflows.status, ["waiting_approval", "running", "pending"])));
    }).catch(() => undefined);
  }
  return { approval: result.approval, executed: true, executionResult: result.executionResult };
}

async function loadApprovalForExecution(
  tx: Tx,
  organizationId: string,
  approvalId: string,
): Promise<ApprovalRequest> {
  const [approval] = await tx
    .select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, approvalId)))
    .limit(1);
  if (!approval) throw errors.notFound("Approval request");
  return approval;
}

async function markApprovalExecuted(
  tx: Tx,
  organizationId: string,
  approvalId: string,
  result: Record<string, unknown>,
  actorUserId: string | null,
): Promise<ApprovalRequest> {
  const [updated] = await tx
    .update(approvalRequests)
    .set({ status: "executed", executedAt: new Date(), executionResult: result, updatedAt: new Date() })
    .where(and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, approvalId)))
    .returning();
  if (!updated) throw errors.internal("Failed to mark approval executed");
  await recordAudit(tx, {
    organizationId,
    userId: actorUserId,
    actorType: actorUserId ? "user" : "system",
    action: AUDIT.approvalExecuted,
    entityType: "approval_request",
    entityId: approvalId,
    newValues: { actionType: updated.actionType, result },
  });
  await enqueueOutbox(tx, {
    organizationId,
    eventType: OUTBOX_EVENTS.approvalCompleted,
    entityType: "approval_request",
    entityId: approvalId,
  });
  await tx
    .insert(idempotencyKeys)
    .values({ organizationId, key: `approval:${approvalId}`, actionType: updated.actionType, result })
    .onConflictDoUpdate({
      target: idempotencyKeys.key,
      set: { result },
    });
  return updated;
}

async function revertApprovalToApproved(organizationId: string, approvalId: string) {
  await withOrgTx(organizationId, async (tx) => {
    await tx
      .update(approvalRequests)
      .set({ status: "approved", updatedAt: new Date() })
      .where(and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, approvalId), eq(approvalRequests.status, "executing")));
  }).catch(() => undefined);
}

/**
 * Executes only an approved, unexpired, hash-matching action with an atomic
 * approved→executing transition so concurrent callers cannot execute twice.
 */
export async function executeApprovedAction(
  organizationId: string,
  approvalId: string,
  actorUserId?: string | null,
): Promise<{ approval: ApprovalRequest; executionResult: Record<string, unknown> }> {
  const locked = await withOrgTx(organizationId, async (tx) => {
    const approval = await loadApprovalForExecution(tx, organizationId, approvalId);
    if (approval.status === "executed") {
      return { done: true as const, approval };
    }
    if (approval.status === "executing") throw errors.conflict("This approved action is already executing");
    if (approval.status !== "approved") {
      throw errors.approvalRequired(`Approval status "${approval.status}" cannot be executed`);
    }
    const now = new Date();
    if (approval.expiresAt.getTime() < now.getTime()) {
      await tx
        .update(approvalRequests)
        .set({ status: "expired", updatedAt: now })
        .where(eq(approvalRequests.id, approval.id));
      throw errors.approvalExpired();
    }
    if (payloadHash(approval.actionPayload) !== approval.payloadHash) {
      throw errors.payloadHashMismatch();
    }
    if (approval.workflowId) {
      const res = await tx.execute(
        sql`select status from workflows where organization_id = ${organizationId} and id = ${approval.workflowId} limit 1`,
      );
      const wfStatus = (res.rows[0] as { status?: string } | undefined)?.status;
      if (wfStatus === "cancelled") {
        throw errors.conflict("The workflow for this approval was cancelled");
      }
    }
    const now2 = new Date();
    const [updated] = await tx
      .update(approvalRequests)
      .set({ status: "executing", updatedAt: now2 })
      .where(and(eq(approvalRequests.id, approval.id), eq(approvalRequests.status, "approved")))
      .returning();
    if (!updated) throw errors.conflict("Approval was already claimed by another executor");
    return { done: false as const, approval: updated };
  });

  if (locked.done) {
    return {
      approval: locked.approval,
      executionResult: (locked.approval.executionResult as Record<string, unknown> | null) ?? {},
    };
  }

  const approval = locked.approval;
  const payload = approval.actionPayload;
  const actor = actorUserId ?? approval.approvedBy ?? null;

  try {
    switch (approval.actionType as ApprovalActionType) {
      case "SEND_EMAIL": {
        const parsed = z
          .object({
            communicationId: z.string().uuid(),
            applicationId: z.string().uuid().optional(),
            to: z.string().email().optional(),
            subject: z.string().optional(),
            body: z.string().optional(),
          })
          .parse(payload);
        // Bind execution to the exact approved content: if the draft changed after
        // approval, a new approval is required instead of sending modified content.
        const binding = await withOrgTx(organizationId, async (tx) => {
          const [row] = await tx
            .select({
              subject: communications.subject,
              body: communications.body,
              candidateEmail: candidates.email,
            })
            .from(communications)
            .innerJoin(
              candidates,
              and(
                eq(candidates.organizationId, communications.organizationId),
                eq(candidates.id, communications.candidateId),
              ),
            )
            .where(and(eq(communications.organizationId, organizationId), eq(communications.id, parsed.communicationId)))
            .limit(1);
          return row ?? null;
        });
        if (!binding) throw errors.notFound("Communication");
        if (
          (parsed.to && parsed.to.toLowerCase() !== binding.candidateEmail.toLowerCase()) ||
          (parsed.subject !== undefined && parsed.subject !== binding.subject) ||
          (parsed.body !== undefined && parsed.body !== binding.body)
        ) {
          throw errors.payloadHashMismatch("Communication changed after approval; a new approval is required");
        }
        const result = await sendCommunication(organizationId, parsed.communicationId, actor);
        const final = await withOrgTx(organizationId, async (tx) =>
          markApprovalExecuted(tx, organizationId, approvalId, { ...result }, actor),
        );
        return { approval: final, executionResult: { ...result } };
      }

      case "APPLY_JOB_REQUIREMENTS": {
        const parsed = z
          .object({ jobId: z.string().uuid() })
          .and(z.record(z.string(), z.unknown()))
          .parse(payload);
        const { jobId, ...fields } = parsed;
        const update = jobUpdateSchema.parse(fields);
        const final = await withOrgTx(organizationId, async (tx) => {
          const [job] = await tx
            .select()
            .from(jobs)
            .where(and(eq(jobs.organizationId, organizationId), eq(jobs.id, jobId)))
            .limit(1);
          if (!job) throw errors.notFound("Job");
          // Approved AI edits may update content/requirements but never publish.
          const [updated] = await tx
            .update(jobs)
            .set({
              ...(update.description !== undefined ? { description: update.description } : {}),
              ...(update.responsibilities !== undefined ? { responsibilities: update.responsibilities } : {}),
              ...(update.requiredSkills !== undefined ? { requiredSkills: update.requiredSkills } : {}),
              ...(update.preferredSkills !== undefined ? { preferredSkills: update.preferredSkills } : {}),
              ...(update.educationRequirements !== undefined ? { educationRequirements: update.educationRequirements } : {}),
              ...(update.minExperience !== undefined ? { minExperience: update.minExperience === null ? null : String(update.minExperience) } : {}),
              ...(update.maxExperience !== undefined ? { maxExperience: update.maxExperience === null ? null : String(update.maxExperience) } : {}),
              updatedBy: actor,
              updatedAt: new Date(),
            })
            .where(eq(jobs.id, job.id))
            .returning();
          await recordAudit(tx, {
            organizationId,
            userId: actor,
            action: AUDIT.jobUpdated,
            entityType: "job",
            entityId: job.id,
            newValues: { viaApprovalId: approvalId, fields: Object.keys(update) },
          });
          return markApprovalExecuted(tx, organizationId, approvalId, { jobId: job.id, updatedFields: Object.keys(update) }, actor);
        });
        return { approval: final, executionResult: { jobId, updatedFields: Object.keys(update) } };
      }

      case "SCHEDULE_INTERVIEW": {
        const parsed = interviewCreateSchema.parse(payload);
        const start = new Date(parsed.scheduledStart);
        const end = new Date(parsed.scheduledEnd);
        const final = await withOrgTx(organizationId, async (tx) => {
          const [appRow] = await tx
            .select({ application: applications, job: jobs })
            .from(applications)
            .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
            .where(and(eq(applications.organizationId, organizationId), eq(applications.id, parsed.applicationId)))
            .limit(1);
          if (!appRow) throw errors.notFound("Application");
          const [interviewer] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.organizationId, organizationId), eq(users.id, parsed.interviewerId), eq(users.isActive, true)))
            .limit(1);
          if (!interviewer) throw errors.validation("Interviewer must be an active member of this organization");
          const conflict = await tx.execute(sql`
            select id from interviews
            where organization_id = ${organizationId}
              and (
                (interviewer_id = ${parsed.interviewerId} and scheduled_start < ${end} and scheduled_end > ${start} and status <> 'cancelled')
                or (application_id = ${parsed.applicationId} and scheduled_start = ${start} and status <> 'cancelled')
              )
            limit 1
          `);
          if (conflict.rows.length > 0) throw errors.conflict("A duplicate or overlapping interview already exists");
          const [created] = await tx
            .insert(interviews)
            .values({
              organizationId,
              applicationId: parsed.applicationId,
              interviewerId: parsed.interviewerId,
              interviewType: parsed.interviewType,
              scheduledStart: start,
              scheduledEnd: end,
              timezone: parsed.timezone,
              meetingUrl: parsed.meetingUrl ?? null,
              status: "scheduled",
              createdBy: actor,
            })
            .returning();
          if (!created) throw errors.internal("Failed to schedule interview");
          await recordAudit(tx, {
            organizationId,
            userId: actor,
            actorType: "agent",
            action: AUDIT.interviewScheduled,
            entityType: "interview",
            entityId: created.id,
            newValues: { applicationId: created.applicationId, viaApprovalId: approvalId },
          });
          await enqueueOutbox(tx, {
            organizationId,
            eventType: OUTBOX_EVENTS.interviewScheduled,
            entityType: "interview",
            entityId: created.id,
          });
          return markApprovalExecuted(tx, organizationId, approvalId, { interviewId: created.id }, actor);
        });
        return { approval: final, executionResult: { interviewId: (final.executionResult as { interviewId?: string })?.interviewId } };
      }

      case "CHANGE_APPLICATION_STAGE": {
        const parsed = z
          .object({ applicationId: z.string().uuid(), newStage: z.enum(ALL_STAGES), reason: z.string().max(1000).optional() })
          .parse(payload);
        const final = await withOrgTx(organizationId, async (tx) => {
          const [app] = await tx
            .select()
            .from(applications)
            .where(and(eq(applications.organizationId, organizationId), eq(applications.id, parsed.applicationId)))
            .limit(1);
          if (!app) throw errors.notFound("Application");
          if (app.currentStage === parsed.newStage) throw errors.conflict("Application is already in that stage");
          const terminal = app.currentStage === "rejected" || app.currentStage === "withdrawn";
          if (terminal && parsed.newStage !== "applied") {
            throw errors.conflict("Reopen a rejected or withdrawn application to Applied first");
          }
          if (parsed.newStage === "hired" && !["offer", "offer_pending"].includes(app.currentStage)) {
            throw errors.validation("Mark a candidate as Hired only from Offer or Offer Pending");
          }
          const nextStatus =
            parsed.newStage === "hired" ? "hired" : parsed.newStage === "rejected" ? "rejected" : parsed.newStage === "withdrawn" ? "withdrawn" : "active";
          await tx
            .update(applications)
            .set({
              currentStage: parsed.newStage as Stage,
              status: nextStatus,
              withdrawnAt: parsed.newStage === "withdrawn" ? new Date() : terminal ? null : app.withdrawnAt,
              updatedAt: new Date(),
            })
            .where(eq(applications.id, app.id));
          await tx.insert(applicationStageHistory).values({
            organizationId,
            applicationId: app.id,
            previousStage: app.currentStage,
            newStage: parsed.newStage,
            reason: parsed.reason ?? "Approved AI-recommended stage change",
            changedBy: actor,
            changeSource: "ai",
          });
          await recordAudit(tx, {
            organizationId,
            userId: actor,
            actorType: "agent",
            action: AUDIT.stageChanged,
            entityType: "application",
            entityId: app.id,
            oldValues: { stage: app.currentStage },
            newValues: { stage: parsed.newStage, reason: parsed.reason ?? null, approvalId, changeSource: "ai" },
          });
          await enqueueOutbox(tx, {
            organizationId,
            eventType: OUTBOX_EVENTS.applicationStageChanged,
            entityType: "application",
            entityId: app.id,
          });
          return markApprovalExecuted(tx, organizationId, approvalId, { applicationId: app.id, newStage: parsed.newStage }, actor);
        });
        return { approval: final, executionResult: { applicationId: parsed.applicationId, newStage: parsed.newStage } };
      }

      case "UPDATE_CANDIDATE_PROFILE": {
        const parsed = z
          .object({ candidateId: z.string().uuid(), fields: z.record(z.string(), z.unknown()) })
          .parse(payload);
        const update = candidateUpdateSchema.parse(parsed.fields);
        const final = await withOrgTx(organizationId, async (tx) => {
          const [candidate] = await tx
            .select()
            .from(candidates)
            .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, parsed.candidateId)))
            .limit(1);
          if (!candidate) throw errors.notFound("Candidate");
          await tx
            .update(candidates)
            .set({
              ...(update.fullName !== undefined ? { fullName: update.fullName } : {}),
              ...(update.phone !== undefined ? { phone: update.phone } : {}),
              ...(update.location !== undefined ? { location: update.location } : {}),
              ...(update.headline !== undefined ? { headline: update.headline } : {}),
              ...(update.summary !== undefined ? { summary: update.summary } : {}),
              ...(update.totalExperienceYears !== undefined
                ? { totalExperienceYears: update.totalExperienceYears === null ? null : String(update.totalExperienceYears) }
                : {}),
              ...(update.skills !== undefined ? { skills: update.skills } : {}),
              updatedAt: new Date(),
            })
            .where(eq(candidates.id, candidate.id));
          await recordAudit(tx, {
            organizationId,
            userId: actor,
            actorType: "agent",
            action: AUDIT.candidateUpdated,
            entityType: "candidate",
            entityId: candidate.id,
            newValues: { viaApprovalId: approvalId, fields: Object.keys(update) },
          });
          return markApprovalExecuted(tx, organizationId, approvalId, { candidateId: candidate.id, updatedFields: Object.keys(update) }, actor);
        });
        return { approval: final, executionResult: { candidateId: parsed.candidateId, updatedFields: Object.keys(update) } };
      }

      case "CREATE_CALENDAR_EVENT": {
        const parsed = z.object({ interviewId: z.string().uuid() }).parse(payload);
        const loaded = await withOrgTx(organizationId, async (tx) => {
          const [interview] = await tx
            .select()
            .from(interviews)
            .where(and(eq(interviews.organizationId, organizationId), eq(interviews.id, parsed.interviewId)))
            .limit(1);
          if (!interview) throw errors.notFound("Interview");
          // Existing calendar events are updated in place to avoid duplicates.
          const [app] = await tx
            .select()
            .from(applications)
            .where(and(eq(applications.organizationId, organizationId), eq(applications.id, interview.applicationId)))
            .limit(1);
          if (!app) throw errors.notFound("Application");
          const [candidate] = await tx
            .select({ email: candidates.email, fullName: candidates.fullName })
            .from(candidates)
            .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, app.candidateId)))
            .limit(1);
          const [job] = await tx
            .select({ title: jobs.title })
            .from(jobs)
            .where(and(eq(jobs.organizationId, organizationId), eq(jobs.id, app.jobId)))
            .limit(1);
          const [interviewer] = await tx
            .select({ email: users.email })
            .from(users)
            .where(and(eq(users.organizationId, organizationId), eq(users.id, interview.interviewerId)))
            .limit(1);
          return { existingEventId: interview.calendarEventId, interview, candidate, job, interviewer };
        });

        const provider = await getCalendarProviderForOrg(organizationId);
        const attendees = [loaded.candidate?.email, loaded.interviewer?.email].filter((v): v is string => Boolean(v));
        const eventInput = {
          title: `${loaded.interview.interviewType.replace(/_/g, " ")} interview — ${loaded.candidate?.fullName ?? "Candidate"}`,
          description: `Interview for ${loaded.job?.title ?? "the role"}.`,
          start: loaded.interview.scheduledStart.toISOString(),
          end: loaded.interview.scheduledEnd.toISOString(),
          timezone: loaded.interview.timezone,
          attendees,
          location: loaded.interview.meetingUrl,
        };
        let calendarEventId = loaded.existingEventId;
        if (calendarEventId) {
          await provider.updateEvent(calendarEventId, eventInput);
        } else {
          calendarEventId = await provider.createEvent(eventInput);
        }

        const final = await withOrgTx(organizationId, async (tx) => {
          await tx
            .update(interviews)
            .set({ calendarEventId, updatedAt: new Date() })
            .where(eq(interviews.id, loaded.interview.id));
          await recordAudit(tx, {
            organizationId,
            userId: actor,
            action: "calendar.event_created",
            entityType: "interview",
            entityId: loaded.interview.id,
            newValues: { calendarEventId, provider: provider.name, viaApprovalId: approvalId },
          });
          return markApprovalExecuted(tx, organizationId, approvalId, { interviewId: loaded.interview.id, calendarEventId, provider: provider.name }, actor);
        });
        return { approval: final, executionResult: { interviewId: loaded.interview.id, calendarEventId, provider: provider.name } };
      }

      case "SHARE_DOCUMENT": {
        const parsed = z
          .object({
            candidateId: z.string().uuid(),
            documentId: z.string().uuid(),
            recipientEmail: z.string().email(),
            message: z.string().max(2000).optional(),
          })
          .parse(payload);
        const loaded = await withOrgTx(organizationId, async (tx) => {
          const [doc] = await tx
            .select({
              objectKey: resumeDocuments.objectKey,
              filename: resumeDocuments.originalFilename,
              mimeType: resumeDocuments.mimeType,
            })
            .from(resumeDocuments)
            .where(
              and(
                eq(resumeDocuments.organizationId, organizationId),
                eq(resumeDocuments.id, parsed.documentId),
                eq(resumeDocuments.candidateId, parsed.candidateId),
              ),
            )
            .limit(1);
          if (!doc) throw errors.notFound("Resume document");
          const [org] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
          return { doc, orgName: org?.name ?? "Our company" };
        });
        const storage = getStorageProvider();
        const presigned = await storage.presignDownload({
          key: loaded.doc.objectKey,
          filename: loaded.doc.filename,
          contentType: loaded.doc.mimeType,
        });
        const final = await withOrgTx(organizationId, async (tx) => {
          const [comm] = await tx
            .insert(communications)
            .values({
              organizationId,
              candidateId: parsed.candidateId,
              channel: "email",
              direction: "outbound",
              subject: `Document shared: ${loaded.doc.filename}`,
              body: parsed.message ?? `A document has been shared with you from ${loaded.orgName}.`,
              status: "sent",
              provider: "share-link",
              sentAt: new Date(),
              createdBy: actor,
            })
            .returning({ id: communications.id });
          return markApprovalExecuted(
            tx,
            organizationId,
            approvalId,
            {
              sharedDocumentId: parsed.documentId,
              recipientEmail: parsed.recipientEmail,
              linkExpiresAt: presigned.expiresAt.toISOString(),
              communicationId: comm?.id,
              note: "Share link expires quickly by design; recipient must use it immediately.",
            },
            actor,
          );
        });
        return { approval: final, executionResult: { url: presigned.url, expiresAt: presigned.expiresAt.toISOString() } };
      }

      default:
        throw errors.validation(`Unsupported approval action type: ${approval.actionType}`);
    }
  } catch (err) {
    await revertApprovalToApproved(organizationId, approvalId);
    throw err;
  }
}

/** Expires stale pending approvals across organizations (daily cron). */
export async function expireStaleApprovals(): Promise<{ expired: number }> {
  const orgRows = await withSystemTx(async (tx) => {
    return tx.select({ id: organizations.id }).from(organizations);
  });
  let expired = 0;
  const now = new Date();
  for (const org of orgRows) {
    const stale = await withOrgTx(org.id, async (tx) => {
      const rows = await tx
        .select()
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, org.id),
            eq(approvalRequests.status, "pending"),
            sql`${approvalRequests.expiresAt} < ${now}`,
          ),
        );
      for (const approval of rows) {
        await tx
          .update(approvalRequests)
          .set({ status: "expired", updatedAt: now })
          .where(eq(approvalRequests.id, approval.id));
        if (approval.workflowId) {
          await tx
            .update(workflows)
            .set({ status: "cancelled", completedAt: now, updatedAt: now })
            .where(
              and(
                eq(workflows.organizationId, org.id),
                eq(workflows.id, approval.workflowId),
                inArray(workflows.status, ["waiting_approval", "pending", "running"]),
              ),
            );
        }
        await recordAudit(tx, {
          organizationId: org.id,
          actorType: "system",
          action: "approval.expired",
          entityType: "approval_request",
          entityId: approval.id,
        });
      }
      return rows.map((r) => r.id);
    });
    for (const id of stale) {
      await resumeApprovalHook(id, { approved: false, expired: true });
    }
    expired += stale.length;
  }
  return { expired };
}

export { inArray };
