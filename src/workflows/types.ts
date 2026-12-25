export type WorkflowBaseArgs = {
  workflowId: string;
  organizationId: string;
};

export type ApplicationIntakeArgs = WorkflowBaseArgs & { applicationId: string };
export type ResumeProcessingArgs = WorkflowBaseArgs & { documentId: string };
export type JobIntelligenceArgs = WorkflowBaseArgs & { jobId: string; trigger: string };
export type StageChangeArgs = WorkflowBaseArgs & { applicationId: string };
export type InterviewWorkflowArgs = WorkflowBaseArgs & {
  interviewId: string;
  event: "scheduled" | "rescheduled";
};
export type FeedbackWorkflowArgs = WorkflowBaseArgs & { interviewId: string };
export type FollowupWorkflowArgs = WorkflowBaseArgs & { applicationId: string; reason: string };

export type ApprovalHookPayload = {
  approved: boolean;
  approvedBy?: string | null;
  rejectedBy?: string | null;
  expired?: boolean;
  reason?: string | null;
};
