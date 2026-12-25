import "server-only";

import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  approvalRequests,
  copilotConversations,
  copilotMessages,
  workflows,
  type StaffRole,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { getPool, withOrgTx } from "@/server/db";
import { decideApproval } from "@/server/services/approvals-service";
import { getApplicationDetails } from "@/server/services/applications-service";
import { getCandidateDetails } from "@/server/services/candidates-service";
import { getJobDetails } from "@/server/services/jobs-service";
import { createCopilotGraph, type ApprovalSummary, type CopilotGraphState } from "@/agents/copilot/graph";
import type { ToolContext } from "@/agents/tools";

let compiled: ReturnType<typeof createCopilotGraph> | null = null;

function getGraph(): ReturnType<typeof createCopilotGraph> {
  if (!compiled) {
    const checkpointer = new PostgresSaver(getPool(), undefined, { schema: "langgraph" });
    compiled = createCopilotGraph(checkpointer);
  }
  return compiled;
}

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(150).optional(),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  context: z
    .object({
      page: z.string().trim().max(100).optional(),
      jobId: z.string().uuid().optional(),
      candidateId: z.string().uuid().optional(),
      applicationId: z.string().uuid().optional(),
    })
    .optional(),
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export async function listConversations(staff: StaffContext) {
  return withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select()
      .from(copilotConversations)
      .where(
        and(
          eq(copilotConversations.organizationId, staff.organizationId),
          eq(copilotConversations.userId, staff.userId),
        ),
      )
      .orderBy(desc(copilotConversations.updatedAt))
      .limit(50);
  });
}

export async function createConversation(staff: StaffContext, input: z.infer<typeof createConversationSchema>) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .insert(copilotConversations)
      .values({
        organizationId: staff.organizationId,
        userId: staff.userId,
        title: input.title ?? "New conversation",
      })
      .returning();
    if (!row) throw errors.internal("Failed to create conversation");
    return row;
  });
}

async function getOwnedConversation(staff: StaffContext, conversationId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [conversation] = await tx
      .select()
      .from(copilotConversations)
      .where(
        and(
          eq(copilotConversations.organizationId, staff.organizationId),
          eq(copilotConversations.id, conversationId),
          eq(copilotConversations.userId, staff.userId),
        ),
      )
      .limit(1);
    if (!conversation) throw errors.notFound("Conversation");
    return conversation;
  });
}

export async function getConversation(staff: StaffContext, conversationId: string) {
  const conversation = await getOwnedConversation(staff, conversationId);
  const messages = await withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select()
      .from(copilotMessages)
      .where(
        and(
          eq(copilotMessages.organizationId, staff.organizationId),
          eq(copilotMessages.conversationId, conversationId),
        ),
      )
      .orderBy(copilotMessages.createdAt)
      .limit(200);
  });
  return { conversation, messages };
}

async function validateContext(
  staff: StaffContext,
  context: SendMessageInput["context"],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!context) return out;
  if (context.page) out.page = context.page.slice(0, 100);
  if (context.jobId) {
    const job = await getJobDetails(staff, context.jobId);
    out.jobId = job.job.id;
  }
  if (context.candidateId) {
    const candidate = await getCandidateDetails(staff, context.candidateId);
    out.candidateId = candidate.candidate.id;
  }
  if (context.applicationId) {
    const app = await getApplicationDetails(staff, context.applicationId);
    out.applicationId = app.application.id;
    if (!out.jobId) out.jobId = app.job.id;
    if (!out.candidateId && app.candidate) out.candidateId = app.candidate.id;
  }
  return out;
}

export type CopilotTurnResult = {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  response: string;
  intent: string;
  toolCalls: Array<{ tool: string; ok: boolean; latencyMs: number; error?: string }>;
  approvals: ApprovalSummary[];
  memory: Record<string, unknown>;
};

/**
 * Runs one conversational turn through the LangGraph Copilot graph, with
 * conversation/org-scoped checkpoint thread IDs and backend-validated context.
 */
export async function sendCopilotMessage(
  staff: StaffContext,
  conversationId: string,
  input: SendMessageInput,
  requestId: string,
): Promise<CopilotTurnResult> {
  assertCan(staff.role, "use_copilot");
  const conversation = await getOwnedConversation(staff, conversationId);
  const context = await validateContext(staff, input.context);

  // Load prior memory from the latest assistant message metadata.
  const prior = await withOrgTx(staff.organizationId, async (tx) => {
    const rows = await tx
      .select()
      .from(copilotMessages)
      .where(
        and(
          eq(copilotMessages.organizationId, staff.organizationId),
          eq(copilotMessages.conversationId, conversationId),
        ),
      )
      .orderBy(desc(copilotMessages.createdAt))
      .limit(6);
    const lastAssistant = rows.find((r) => r.role === "assistant");
    const meta = (lastAssistant?.metadata ?? {}) as { memory?: Record<string, unknown> };
    return meta.memory ?? {};
  });

  const userRow = await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .insert(copilotMessages)
      .values({
        organizationId: staff.organizationId,
        conversationId,
        role: "user",
        content: input.content,
        metadata: { context },
      })
      .returning();
    if (!row) throw errors.internal("Failed to save message");
    if (conversation.title === "New conversation") {
      const title = input.content.replace(/\s+/g, " ").trim().slice(0, 60) || "New conversation";
      await tx
        .update(copilotConversations)
        .set({ title, updatedAt: new Date() })
        .where(eq(copilotConversations.id, conversationId));
    } else {
      await tx
        .update(copilotConversations)
        .set({ updatedAt: new Date() })
        .where(eq(copilotConversations.id, conversationId));
    }
    return row;
  });

  const toolContext: ToolContext = {
    staff,
    requestId,
    page: context.page,
    jobId: context.jobId,
    candidateId: context.candidateId,
    applicationId: context.applicationId,
  };

  const initialState: CopilotGraphState = {
    userMessage: input.content,
    intent: "",
    context,
    memory: prior as CopilotGraphState["memory"],
    plan: [],
    toolResults: [],
    response: "",
    updatedMemory: prior as CopilotGraphState["memory"],
    approvals: [],
  };

  let finalState: CopilotGraphState;
  try {
    finalState = (await getGraph().invoke(initialState, {
      configurable: {
        thread_id: `${staff.organizationId}:${conversationId}`,
        toolContext,
      },
      recursionLimit: 10,
    })) as CopilotGraphState;
  } catch (err) {
    console.error("[copilot] graph failed", err instanceof Error ? err.message : "unknown");
    finalState = {
      ...initialState,
      intent: "general",
      response:
        "I hit an error while processing that request. No action was executed. Please try rephrasing or use the relevant page directly.",
      updatedMemory: initialState.memory,
      approvals: [],
    };
  }

  const toolCalls = finalState.toolResults.map((r) => ({
    tool: r.tool,
    ok: r.ok,
    latencyMs: r.latencyMs,
    ...(r.error ? { error: r.error } : {}),
  }));

  const assistantRow = await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .insert(copilotMessages)
      .values({
        organizationId: staff.organizationId,
        conversationId,
        role: "assistant",
        content: finalState.response,
        metadata: {
          intent: finalState.intent,
          toolCalls,
          approvals: finalState.approvals,
          memory: finalState.updatedMemory,
        },
      })
      .returning();
    await tx
      .update(copilotConversations)
      .set({ updatedAt: new Date() })
      .where(eq(copilotConversations.id, conversationId));
    return row;
  });
  if (!assistantRow) throw errors.internal("Failed to save assistant response");

  return {
    conversationId,
    userMessageId: userRow.id,
    assistantMessageId: assistantRow.id,
    response: finalState.response,
    intent: finalState.intent,
    toolCalls,
    approvals: finalState.approvals,
    memory: finalState.updatedMemory as Record<string, unknown>,
  };
}

export async function decideCopilotAction(
  staff: StaffContext,
  approvalId: string,
  decision: "approve" | "reject",
  reason?: string,
) {
  await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, staff.organizationId),
          eq(approvalRequests.id, approvalId),
        ),
      )
      .limit(1);
    if (!row) throw errors.notFound("Approval request");
  });
  return decideApproval(staff, approvalId, decision, reason);
}

/** Execution status lookup for a workflow id or agent execution id. */
export async function getCopilotExecution(staff: StaffContext, executionId: string) {
  if (!["admin", "recruiter"].includes(staff.role)) {
    throw errors.forbidden("Only recruiters and administrators can inspect execution traces");
  }
  void (staff.role as StaffRole);
  return withOrgTx(staff.organizationId, async (tx) => {
    const [workflow] = await tx
      .select()
      .from(workflows)
      .where(and(eq(workflows.organizationId, staff.organizationId), eq(workflows.id, executionId)))
      .limit(1);
    if (workflow) {
      return {
        type: "workflow" as const,
        id: workflow.id,
        status: workflow.status,
        workflowType: workflow.workflowType,
        currentStep: workflow.currentStep,
        errorMessage: workflow.errorMessage,
        output: workflow.outputPayload,
        startedAt: workflow.startedAt,
        completedAt: workflow.completedAt,
      };
    }
    const [approval] = await tx
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.organizationId, staff.organizationId), eq(approvalRequests.id, executionId)))
      .limit(1);
    if (approval) {
      return {
        type: "approval" as const,
        id: approval.id,
        status: approval.status,
        actionType: approval.actionType,
        result: approval.executionResult,
        executedAt: approval.executedAt,
      };
    }
    throw errors.notFound("Execution");
  });
}

export function getSuggestedPrompts(page?: string): string[] {
  const base = [
    "Show me the best matching candidates for Senior Python Developer",
    "Summarize recent applications",
    "Show pending follow-ups and approvals",
    "Explain the hiring funnel and bottlenecks",
  ];
  if (page?.startsWith("/candidates") || page?.startsWith("/applications")) {
    return [
      "Summarize this candidate and list questions to verify",
      "Draft a follow-up email for this candidate",
      ...base.slice(0, 2),
    ];
  }
  if (page?.startsWith("/jobs")) {
    return [
      "Generate a job description for this role",
      "Find matching candidates for this job",
      "Analyze the pipeline for this job",
      ...base.slice(0, 2),
    ];
  }
  return base;
}
