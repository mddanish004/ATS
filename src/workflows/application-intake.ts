import {
  completeWorkflowStep,
  failWorkflowStep,
  loadApplicationIntakeStep,
  markWorkflowRunningStep,
  matchApplicationStep,
  notifyNewApplicationStep,
  parseResumeStep,
  screenApplicationStep,
  sendAcknowledgementStep,
} from "@/workflows/steps";
import type { ApplicationIntakeArgs } from "@/workflows/types";

/**
 * Trigger 1: New candidate application.
 * validate → acknowledge → parse resume (if needed) → match → screen → notify recruiter.
 * IDs and summaries only; no raw resume text crosses workflow boundaries.
 */
export async function applicationIntakeWorkflow(args: ApplicationIntakeArgs) {
  "use workflow";
  const { workflowId, organizationId, applicationId } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const app = await loadApplicationIntakeStep({ organizationId, workflowId, applicationId });
    const ack = await sendAcknowledgementStep({ organizationId, workflowId, applicationId });

    let resumeStatus = app.resumeStatus ?? "none";
    if (app.resumeDocumentId) {
      const parsed = await parseResumeStep({
        organizationId,
        workflowId,
        documentId: app.resumeDocumentId,
      });
      resumeStatus = parsed.status;
    }

    const match = await matchApplicationStep({ organizationId, workflowId, applicationId });
    await screenApplicationStep({ organizationId, workflowId, applicationId });
    const notified = await notifyNewApplicationStep({ organizationId, workflowId, applicationId });

    const output = {
      applicationId,
      resumeStatus,
      matchScore: match.overallScore,
      matchId: match.matchId,
      acknowledgement: ack.status,
      notified: notified.notified,
    };
    await completeWorkflowStep({ organizationId, workflowId, output });
    return { workflowId, status: "completed", ...output };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Application intake failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
