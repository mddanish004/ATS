import "server-only";

import { and, eq, sql } from "drizzle-orm";
import {
  workflowSteps,
  workflows,
  type Workflow,
  type WorkflowStatus,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import { withOrgTx, type Tx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

export async function createWorkflowRecord(
  organizationId: string,
  input: {
    workflowType: string;
    triggerType: string;
    inputPayload: Record<string, unknown>;
  },
): Promise<Workflow> {
  return withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .insert(workflows)
      .values({
        organizationId,
        workflowType: input.workflowType,
        triggerType: input.triggerType,
        status: "pending",
        inputPayload: input.inputPayload,
        currentStep: null,
      })
      .returning();
    if (!row) throw errors.internal("Failed to create workflow record");
    await recordAudit(tx, {
      organizationId,
      actorType: "system",
      action: AUDIT.workflowStarted,
      entityType: "workflow",
      entityId: row.id,
      newValues: { workflowType: input.workflowType, triggerType: input.triggerType },
    });
    return row;
  });
}

export async function setWorkflowState(
  organizationId: string,
  workflowId: string,
  patch: {
    status?: WorkflowStatus;
    currentStep?: string | null;
    outputPayload?: Record<string, unknown>;
    errorMessage?: string | null;
    retryCount?: number;
    startedAt?: Date | null;
    completedAt?: Date | null;
  },
): Promise<Workflow | null> {
  return withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .update(workflows)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)))
      .returning();
    return row ?? null;
  });
}

export async function completeWorkflow(
  organizationId: string,
  workflowId: string,
  outputPayload: Record<string, unknown>,
): Promise<void> {
  await withOrgTx(organizationId, async (tx) => {
    await tx
      .update(workflows)
      .set({
        status: "completed",
        outputPayload,
        currentStep: "completed",
        completedAt: new Date(),
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)));
    await recordAudit(tx, {
      organizationId,
      actorType: "system",
      action: AUDIT.workflowCompleted,
      entityType: "workflow",
      entityId: workflowId,
      newValues: outputPayload,
    });
  });
}

export async function failWorkflow(
  organizationId: string,
  workflowId: string,
  errorMessage: string,
): Promise<void> {
  await withOrgTx(organizationId, async (tx) => {
    await tx
      .update(workflows)
      .set({
        status: "failed",
        errorMessage: errorMessage.slice(0, 500),
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)));
    await recordAudit(tx, {
      organizationId,
      actorType: "system",
      action: AUDIT.workflowFailed,
      entityType: "workflow",
      entityId: workflowId,
      newValues: { error: errorMessage.slice(0, 300) },
    });
  });
}

export async function cancelWorkflowTracking(
  organizationId: string,
  workflowId: string,
  actorUserId: string | null,
  reason = "Cancelled by user",
): Promise<Workflow> {
  return withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .update(workflows)
      .set({ status: "cancelled", completedAt: new Date(), errorMessage: reason, updatedAt: new Date() })
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)))
      .returning();
    if (!row) throw errors.notFound("Workflow");
    await recordAudit(tx, {
      organizationId,
      userId: actorUserId,
      actorType: actorUserId ? "user" : "system",
      action: AUDIT.workflowCancelled,
      entityType: "workflow",
      entityId: workflowId,
      newValues: { reason },
    });
    return row;
  });
}

/**
 * Runs a workflow step's business logic while recording a workflow_steps row.
 * Steps must return plain serializable objects (IDs and short summaries only).
 */
export async function runTrackedStep<T extends Record<string, unknown>>(
  organizationId: string,
  workflowId: string,
  stepName: string,
  input: { agentName?: string | null; inputPayload?: Record<string, unknown> },
  fn: () => Promise<{ summary?: string; data: T }>,
): Promise<T> {
  const stepId = await withOrgTx(organizationId, async (tx) => {
    const [step] = await tx
      .insert(workflowSteps)
      .values({
        organizationId,
        workflowId,
        stepName,
        agentName: input.agentName ?? null,
        status: "running",
        inputPayload: input.inputPayload ?? {},
        startedAt: new Date(),
      })
      .returning({ id: workflowSteps.id });
    await tx
      .update(workflows)
      .set({
        status: "running",
        currentStep: stepName,
        startedAt: sqlCoalesceStarted(),
        updatedAt: new Date(),
      })
      .where(and(eq(workflows.organizationId, organizationId), eq(workflows.id, workflowId)));
    return step?.id ?? null;
  });

  try {
    const result = await fn();
    if (stepId) {
      await withOrgTx(organizationId, async (tx) => {
        await tx
          .update(workflowSteps)
          .set({
            status: "completed",
            outputPayload: { summary: result.summary ?? null, ...result.data },
            completedAt: new Date(),
          })
          .where(eq(workflowSteps.id, stepId));
      });
    }
    return result.data;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Step failed";
    if (stepId) {
      await withOrgTx(organizationId, async (tx) => {
        await tx
          .update(workflowSteps)
          .set({ status: "failed", errorMessage: message.slice(0, 500), completedAt: new Date() })
          .where(eq(workflowSteps.id, stepId));
      }).catch(() => undefined);
    }
    throw err;
  }
}

// startedAt should keep the first start time; use SQL coalesce via drizzle sql template.
function sqlCoalesceStarted() {
  return sql`coalesce(${workflows.startedAt}, now())`;
}

export type WorkflowTx = Tx;
