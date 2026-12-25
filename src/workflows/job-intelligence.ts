import { createHook } from "workflow";
import { approvalHookToken } from "@/lib/approval-token";
import {
  cancelWorkflowStep,
  completeWorkflowStep,
  executeApprovedActionStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  markWorkflowWaitingStep,
  prepareJobApprovalStep,
} from "@/workflows/steps";
import type { ApprovalHookPayload, JobIntelligenceArgs } from "@/workflows/types";

/**
 * Trigger 3: Job created/published → analyze JD, extract requirements and
 * request recruiter approval before applying any AI-proposed requirements.
 */
export async function jobIntelligenceWorkflow(args: JobIntelligenceArgs) {
  "use workflow";
  const { workflowId, organizationId, jobId, trigger } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const prepared = await prepareJobApprovalStep({ organizationId, workflowId, jobId, trigger });
    if (!prepared.approvalId) {
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: { jobId, analyzed: true, applied: false },
      });
      return { workflowId, status: "completed" };
    }

    await markWorkflowWaitingStep({ organizationId, workflowId, approvalId: prepared.approvalId });
    using hook = createHook<ApprovalHookPayload>({ token: approvalHookToken(prepared.approvalId) });
    const decision = await hook;
    if (decision?.approved) {
      await executeApprovedActionStep({
        organizationId,
        workflowId,
        approvalId: prepared.approvalId,
        approvedBy: decision.approvedBy ?? null,
      });
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: { jobId, analyzed: true, applied: true, approvalId: prepared.approvalId },
      });
      return { workflowId, status: "completed" };
    }
    await cancelWorkflowStep({ organizationId, workflowId, reason: "Job analysis approval rejected or expired" });
    return { workflowId, status: "cancelled" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Job intelligence workflow failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
