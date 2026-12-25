import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  agentExecutions,
  applications,
  approvalRequests,
  interviews,
  jobs,
  resumeDocuments,
  workflowSteps,
  workflows,
  type Workflow,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withOrgTx } from "@/server/db";
import { cancelWorkflowTracking } from "@/server/services/workflow-tracking";
import {
  createAndStartWorkflow,
  startWorkflowByType,
  WORKFLOW_TYPES,
  type WorkflowType,
} from "@/server/workflows/dispatcher";

export const workflowStartSchema = z.object({
  workflowType: z.enum(WORKFLOW_TYPES),
  input: z.record(z.string(), z.unknown()).default({}),
});

export const workflowListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["pending", "running", "waiting_approval", "completed", "failed", "cancelled", "retry_scheduled", "all"]).default("all"),
  workflowType: z.enum([...WORKFLOW_TYPES, "all"]).default("all"),
});
export type WorkflowListQuery = z.infer<typeof workflowListQuerySchema>;

function requireUuid(payload: Record<string, unknown>, key: string): string {
  const parsed = z.string().uuid().safeParse(payload[key]);
  if (!parsed.success) throw errors.validation(`${key} must be a valid UUID`);
  return parsed.data;
}

export async function startWorkflow(
  staff: StaffContext,
  input: z.infer<typeof workflowStartSchema>,
): Promise<Workflow> {
  assertCan(staff.role, "manage_workflows");
  const type = input.workflowType as WorkflowType;
  const payload = input.input;

  // Verify all referenced IDs belong to the caller's organization.
  const verifiedPayload: Record<string, unknown> = {};
  await withOrgTx(staff.organizationId, async (tx) => {
    if (type === "application_intake" || type === "stage_change" || type === "followup") {
      const applicationId = requireUuid(payload, "applicationId");
      const [app] = await tx
        .select({ id: applications.id })
        .from(applications)
        .where(and(eq(applications.organizationId, staff.organizationId), eq(applications.id, applicationId)))
        .limit(1);
      if (!app) throw errors.notFound("Application");
      verifiedPayload.applicationId = app.id;
      if (type === "followup") {
        verifiedPayload.reason = typeof payload.reason === "string" && payload.reason.trim() ? payload.reason.trim().slice(0, 200) : "Recruiter initiated follow-up";
      }
    } else if (type === "resume_processing") {
      const documentId = requireUuid(payload, "documentId");
      const [doc] = await tx
        .select({ id: resumeDocuments.id })
        .from(resumeDocuments)
        .where(and(eq(resumeDocuments.organizationId, staff.organizationId), eq(resumeDocuments.id, documentId)))
        .limit(1);
      if (!doc) throw errors.notFound("Resume document");
      verifiedPayload.documentId = doc.id;
    } else if (type === "job_intelligence") {
      const jobId = requireUuid(payload, "jobId");
      const [job] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(and(eq(jobs.organizationId, staff.organizationId), eq(jobs.id, jobId)))
        .limit(1);
      if (!job) throw errors.notFound("Job");
      verifiedPayload.jobId = job.id;
      verifiedPayload.trigger = "manual";
    } else if (type === "interview") {
      const interviewId = requireUuid(payload, "interviewId");
      const [row] = await tx
        .select({ id: interviews.id })
        .from(interviews)
        .where(and(eq(interviews.organizationId, staff.organizationId), eq(interviews.id, interviewId)))
        .limit(1);
      if (!row) throw errors.notFound("Interview");
      verifiedPayload.interviewId = row.id;
      verifiedPayload.event = "scheduled";
    } else if (type === "feedback_summary") {
      const interviewId = requireUuid(payload, "interviewId");
      const [row] = await tx
        .select({ id: interviews.id })
        .from(interviews)
        .where(and(eq(interviews.organizationId, staff.organizationId), eq(interviews.id, interviewId)))
        .limit(1);
      if (!row) throw errors.notFound("Interview");
      verifiedPayload.interviewId = row.id;
    }
  });

  return createAndStartWorkflow(staff.organizationId, {
    workflowType: type,
    triggerType: "recruiter_initiated",
    inputPayload: verifiedPayload,
  });
}

export async function listWorkflows(staff: StaffContext, query: WorkflowListQuery) {
  assertCan(staff.role, "manage_workflows");
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions = [eq(workflows.organizationId, staff.organizationId)];
    if (query.status !== "all") conditions.push(eq(workflows.status, query.status));
    if (query.workflowType !== "all") conditions.push(eq(workflows.workflowType, query.workflowType));
    const where = and(...conditions);
    const [countRow] = await tx.select({ n: sql<number>`count(*)::int` }).from(workflows).where(where);
    const rows = await tx
      .select()
      .from(workflows)
      .where(where)
      .orderBy(desc(workflows.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const total = countRow?.n ?? 0;
    return { items: rows, page: query.page, pageSize: query.pageSize, total, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  });
}

export async function getWorkflowDetails(staff: StaffContext, workflowId: string) {
  assertCan(staff.role, "manage_workflows");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [workflow] = await tx
      .select()
      .from(workflows)
      .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, workflowId)))
      .limit(1);
    if (!workflow) throw errors.notFound("Workflow");
    const steps = await tx
      .select()
      .from(workflowSteps)
      .where(and(eq(workflowSteps.organizationId, staff.organizationId), eq(workflowSteps.workflowId, workflowId)))
      .orderBy(asc(workflowSteps.createdAt));
    const approvals = await tx
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.organizationId, staff.organizationId), eq(approvalRequests.workflowId, workflowId)))
      .orderBy(desc(approvalRequests.createdAt));
    const executions = await tx
      .select()
      .from(agentExecutions)
      .where(and(eq(agentExecutions.organizationId, staff.organizationId), eq(agentExecutions.workflowId, workflowId)))
      .orderBy(desc(agentExecutions.startedAt));
    return { workflow, steps, approvals, executions };
  });
}

export async function listWorkflowSteps(staff: StaffContext, workflowId: string) {
  const details = await getWorkflowDetails(staff, workflowId);
  return details.steps;
}

export async function cancelWorkflow(staff: StaffContext, workflowId: string) {
  assertCan(staff.role, "manage_workflows");
  const existing = await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(workflows)
      .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, workflowId)))
      .limit(1);
    return row ?? null;
  });
  if (!existing) throw errors.notFound("Workflow");
  if (existing.status === "cancelled") return existing;
  if (existing.status === "completed" || existing.status === "failed") {
    throw errors.conflict(`Workflow is already ${existing.status} and cannot be cancelled`);
  }
  const cancelled = await cancelWorkflowTracking(staff.organizationId, workflowId, staff.userId, "Cancelled by recruiter");
  await withOrgTx(staff.organizationId, async (tx) => {
    await tx
      .update(approvalRequests)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(approvalRequests.organizationId, staff.organizationId),
          eq(approvalRequests.workflowId, workflowId),
          eq(approvalRequests.status, "pending"),
        ),
      );
  });
  return cancelled;
}

export async function retryWorkflow(staff: StaffContext, workflowId: string) {
  assertCan(staff.role, "manage_workflows");
  const existing = await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(workflows)
      .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, workflowId)))
      .limit(1);
    if (!row) throw errors.notFound("Workflow");
    if (row.status !== "failed" && row.status !== "retry_scheduled") {
      throw errors.conflict(`Only failed workflows can be retried (current status: ${row.status})`);
    }
    const [updated] = await tx
      .update(workflows)
      .set({
        status: "pending",
        errorMessage: null,
        completedAt: null,
        retryCount: row.retryCount + 1,
        updatedAt: new Date(),
      })
      .where(eq(workflows.id, row.id))
      .returning();
    if (!updated) throw errors.internal("Failed to reset workflow");
    return updated;
  });

  await startWorkflowByType(existing);
  return (
    (await withOrgTx(staff.organizationId, async (tx) => {
      const [row] = await tx.select().from(workflows).where(eq(workflows.id, workflowId)).limit(1);
      return row ?? null;
    })) ?? existing
  );
}
