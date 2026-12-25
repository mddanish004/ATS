import { createHook } from "workflow";
import { approvalHookToken } from "@/lib/approval-token";
import {
  cancelWorkflowStep,
  completeWorkflowStep,
  executeApprovedActionStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  markWorkflowWaitingStep,
  prepareStageChangeEmailStep,
} from "@/workflows/steps";
import type { ApprovalHookPayload, StageChangeArgs } from "@/workflows/types";

/**
 * Trigger 4: Application stage changed → optionally draft candidate email →
 * require approval → execute exactly once after approval.
 */
export async function stageChangeWorkflow(args: StageChangeArgs) {
  "use workflow";
  const { workflowId, organizationId, applicationId } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const prepared = await prepareStageChangeEmailStep({ organizationId, workflowId, applicationId });
    if (!prepared.approvalId) {
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: { applicationId, emailDrafted: false },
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
        output: { applicationId, emailDrafted: true, approvalId: prepared.approvalId, executed: true },
      });
      return { workflowId, status: "completed" };
    }
    await cancelWorkflowStep({ organizationId, workflowId, reason: "Stage-change communication rejected or expired" });
    return { workflowId, status: "cancelled" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Stage change workflow failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
