import {
  completeWorkflowStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  notifyFeedbackSummaryStep,
  summarizeFeedbackStep,
} from "@/workflows/steps";
import type { FeedbackWorkflowArgs } from "@/workflows/types";

/** Trigger 6: Interview feedback submitted → summarize → notify recruiter. */
export async function interviewFeedbackWorkflow(args: FeedbackWorkflowArgs) {
  "use workflow";
  const { workflowId, organizationId, interviewId } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const summarized = await summarizeFeedbackStep({ organizationId, workflowId, interviewId });
    const notified = await notifyFeedbackSummaryStep({ organizationId, workflowId, interviewId });
    const output = {
      interviewId,
      summaryId: summarized.summaryId,
      notified: notified.notified,
    };
    await completeWorkflowStep({ organizationId, workflowId, output });
    return { workflowId, status: "completed", ...output };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Feedback workflow failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
