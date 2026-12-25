import { createHook } from "workflow";
import { approvalHookToken } from "@/lib/approval-token";
import {
  cancelWorkflowStep,
  completeWorkflowStep,
  executeApprovedActionStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  markWorkflowWaitingStep,
  prepareInterviewApprovalsStep,
} from "@/workflows/steps";
import type { ApprovalHookPayload, InterviewWorkflowArgs } from "@/workflows/types";

/**
 * Trigger 5: Interview scheduled/rescheduled → request calendar event and
 * invitation approvals; wait on the primary approval hook before execution.
 */
export async function interviewWorkflow(args: InterviewWorkflowArgs) {
  "use workflow";
  const { workflowId, organizationId, interviewId, event } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const prepared = await prepareInterviewApprovalsStep({
      organizationId,
      workflowId,
      interviewId,
      event,
    });
    if (!prepared.waitApprovalId) {
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: { interviewId, approvalsCreated: false },
      });
      return { workflowId, status: "completed" };
    }
    await markWorkflowWaitingStep({ organizationId, workflowId, approvalId: prepared.waitApprovalId });
    using hook = createHook<ApprovalHookPayload>({ token: approvalHookToken(prepared.waitApprovalId) });
    const decision = await hook;
    if (decision?.approved) {
      await executeApprovedActionStep({
        organizationId,
        workflowId,
        approvalId: prepared.waitApprovalId,
        approvedBy: decision.approvedBy ?? null,
      });
      await completeWorkflowStep({
        organizationId,
        workflowId,
        output: {
          interviewId,
          invitationApprovalId: prepared.invitationApprovalId,
          calendarApprovalId: prepared.calendarApprovalId,
          executedApprovalId: prepared.waitApprovalId,
        },
      });
      return { workflowId, status: "completed" };
    }
    await cancelWorkflowStep({ organizationId, workflowId, reason: "Interview invitation or calendar approval rejected" });
    return { workflowId, status: "cancelled" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Interview workflow failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
