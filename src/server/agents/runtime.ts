import {
  agentExecutions,
  type WorkflowStatus,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { withOrgTx } from "@/server/db";

export type AgentRunResult<T> = {
  data: T;
  outputSummary: string;
  outputData?: Record<string, unknown>;
  modelName?: string;
  tokenUsage?: Record<string, number>;
};

export type AgentLogInput = {
  organizationId: string;
  agentName: string;
  userId?: string | null;
  workflowId?: string | null;
  inputSummary: string;
};

/**
 * Wraps an agent call with execution metadata logging. LLM/external calls happen
 * outside any database transaction; only short transactions record start/completion.
 * Never pass raw resume or prompt contents into summaries.
 */
export async function runLoggedAgent<T>(
  input: AgentLogInput,
  run: () => Promise<AgentRunResult<T>>,
): Promise<T> {
  const startedAt = Date.now();
  const [execution] = await withOrgTx(input.organizationId, async (tx) => {
    return tx
      .insert(agentExecutions)
      .values({
        organizationId: input.organizationId,
        agentName: input.agentName,
        workflowId: input.workflowId ?? null,
        userId: input.userId ?? null,
        inputSummary: input.inputSummary.slice(0, 500),
        status: "running",
      })
      .returning({ id: agentExecutions.id });
  });

  try {
    const result = await run();
    const latencyMs = Date.now() - startedAt;
    if (execution) {
      await withOrgTx(input.organizationId, async (tx) => {
        await tx
          .update(agentExecutions)
          .set({
            status: "completed",
            outputSummary: result.outputSummary.slice(0, 500),
            outputData: result.outputData ?? null,
            modelName: result.modelName ?? null,
            tokenUsage: result.tokenUsage ?? null,
            latencyMs,
            completedAt: new Date(),
          })
          .where(eq(agentExecutions.id, execution.id));
      });
    }
    return result.data;
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    if (execution) {
      await withOrgTx(input.organizationId, async (tx) => {
        await tx
          .update(agentExecutions)
          .set({
            status: "failed",
            errorMessage: (err instanceof Error ? err.message : "Agent failed").slice(0, 500),
            latencyMs,
            completedAt: new Date(),
          })
          .where(eq(agentExecutions.id, execution.id));
      }).catch(() => undefined);
    }
    throw err;
  }
}

export type AgentExecutionStatus = WorkflowStatus;
