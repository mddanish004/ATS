import {
  completeWorkflowStep,
  failWorkflowStep,
  markWorkflowRunningStep,
  matchCandidateApplicationsStep,
  notifyResumeProcessedStep,
  parseResumeStep,
} from "@/workflows/steps";
import type { ResumeProcessingArgs } from "@/workflows/types";

/** Trigger 2: Resume uploaded/parsed → parse → recalculate matches → notify recruiter. */
export async function resumeProcessingWorkflow(args: ResumeProcessingArgs) {
  "use workflow";
  const { workflowId, organizationId, documentId } = args;
  try {
    await markWorkflowRunningStep({ organizationId, workflowId });
    const parsed = await parseResumeStep({ organizationId, workflowId, documentId });
    const matched = await matchCandidateApplicationsStep({
      organizationId,
      workflowId,
      candidateId: parsed.candidateId,
    });
    const notified = await notifyResumeProcessedStep({
      organizationId,
      workflowId,
      documentId,
      candidateId: parsed.candidateId,
      status: parsed.status,
      skills: parsed.skills,
    });
    const output = {
      documentId,
      candidateId: parsed.candidateId,
      resumeStatus: parsed.status,
      skills: parsed.skills,
      matchesRecalculated: matched.matched,
      notified: notified.notified,
    };
    await completeWorkflowStep({ organizationId, workflowId, output });
    return { workflowId, status: "completed", ...output };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Resume processing failed";
    await failWorkflowStep({ organizationId, workflowId, error: message });
    throw err;
  }
}
