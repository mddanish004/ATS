import { createHook } from "workflow";
import { approvalHookToken } from "@/lib/approval-token";
import {
  cancelWorkflowStep,
  completeWorkflowStep,
  executeApprovedActionStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  markWorkflowWaitingStep,
  prepareFollowUpEmailStep,
} from "@/workflows/steps";
import type { ApprovalHookPayload, FollowupWorkflowArgs } from "@/workflows/types";

/**
 * Trigger 7 (candidate non-response): draft a bounded follow-up, require human
 * approval, and execute once. Cron enforces threshold and message limits.
 */
export async function followupWorkflow(args: FollowupWorkflowArgs) {
  "use workflow";
  const { workflowId, organizationId, applicationId, reason } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const prepared = await prepareFollowUpEmailStep({
      organizationId,
      workflowId,
      applicationId,
      reason,
    });
    if (!prepared.approvalId) {
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: { applicationId, drafted: false },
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
        output: { applicationId, drafted: true, approvalId: prepared.approvalId, executed: true },
      });
      return { workflowId, status: "completed" };
    }
    await cancelWorkflowStep({ organizationId, workflowId, reason: "Follow-up rejected or expired" });
    return { workflowId, status: "cancelled" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Follow-up workflow failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
