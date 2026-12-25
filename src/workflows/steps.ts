import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import {
  applications,
  approvalRequests,
  candidates,
  interviews,
  jobs,
  resumeDocuments,
} from "@/db/schema";
import type { EmailPurpose } from "@/agents/communication/templates";
import { runFeedbackSummaryAgent } from "@/agents/feedback-summary";
import { runMatchingAgent } from "@/agents/matching";
import { runResumeParsingAgent } from "@/agents/resume-parsing";
import { runScreeningAgent } from "@/agents/screening";
import { analyzeJobDescription } from "@/agents/job-description";
import { errors } from "@/lib/errors";
import { withOrgTx } from "@/server/db";
import { createApprovalRequest, executeApprovedAction } from "@/server/services/approvals-service";
import {
  createApplicationEmailDraft,
  createInterviewEmailDraft,
  sendApplicationAcknowledgement,
} from "@/server/services/communication-service";
import { notifyRecruiters } from "@/server/services/notification-service";
import { getSystemStaffContext } from "@/server/services/system-context";
import {
  cancelWorkflowTracking,
  completeWorkflow,
  failWorkflow,
  runTrackedStep,
  setWorkflowState,
} from "@/server/services/workflow-tracking";

/* -------------------------------------------------------------------------- */
/* Lifecycle steps                                                             */
/* -------------------------------------------------------------------------- */

export async function markWorkflowRunningStep(input: { organizationId: string; workflowId: string }) {
  "use step";
  await setWorkflowState(input.organizationId, input.workflowId, { status: "running" });
  return { ok: true };
}

export async function markWorkflowWaitingStep(input: {
  organizationId: string;
  workflowId: string;
  approvalId: string;
}) {
  "use step";
  await setWorkflowState(input.organizationId, input.workflowId, {
    status: "waiting_approval",
    currentStep: "awaiting_approval",
  });
  const [approval] = await withOrgTx(input.organizationId, async (tx) =>
    tx
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(and(eq(approvalRequests.organizationId, input.organizationId), eq(approvalRequests.id, input.approvalId)))
      .limit(1),
  );
  return { approvalId: approval?.id ?? null };
}

export async function completeWorkflowStep(input: {
  organizationId: string;
  workflowId: string;
  output: Record<string, unknown>;
}) {
  "use step";
  await completeWorkflow(input.organizationId, input.workflowId, input.output);
  return { completed: true };
}

export async function cancelWorkflowStep(input: {
  organizationId: string;
  workflowId: string;
  reason: string;
}) {
  "use step";
  await cancelWorkflowTracking(input.organizationId, input.workflowId, null, input.reason);
  return { cancelled: true };
}

export async function failWorkflowStep(input: {
  organizationId: string;
  workflowId: string;
  error: string;
}) {
  "use step";
  await failWorkflow(input.organizationId, input.workflowId, input.error);
  return { failed: true };
}

/* -------------------------------------------------------------------------- */
/* Application intake                                                          */
/* -------------------------------------------------------------------------- */

export async function loadApplicationIntakeStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "load_application",
    { inputPayload: { applicationId: input.applicationId } },
    async () => {
      const data = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select({
            application: applications,
            job: jobs,
            resumeDocumentId: applications.resumeDocumentId,
          })
          .from(applications)
          .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
          .where(
            and(
              eq(applications.organizationId, input.organizationId),
              eq(applications.id, input.applicationId),
            ),
          )
          .limit(1);
        if (!row) throw errors.notFound("Application");
        let resumeStatus: string | null = null;
        if (row.application.resumeDocumentId) {
          const [doc] = await tx
            .select({ parsingStatus: resumeDocuments.parsingStatus })
            .from(resumeDocuments)
            .where(eq(resumeDocuments.id, row.application.resumeDocumentId))
            .limit(1);
          resumeStatus = doc?.parsingStatus ?? null;
        }
        return {
          applicationId: row.application.id,
          candidateId: row.application.candidateId,
          jobId: row.job.id,
          jobTitle: row.job.title,
          resumeDocumentId: row.application.resumeDocumentId,
          resumeStatus,
          jobStatus: row.job.status,
        };
      });
      return { summary: `Loaded application ${input.applicationId}`, data };
    },
  );
}

export async function sendAcknowledgementStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep<{ status: string; communicationId: string | null; error?: string }>(
    input.organizationId,
    input.workflowId,
    "send_acknowledgement",
    { inputPayload: { applicationId: input.applicationId } },
    async () => {
      try {
        const result = await sendApplicationAcknowledgement(input.organizationId, input.applicationId);
        return {
          summary: `Acknowledgement ${result.status}`,
          data: { status: result.status, communicationId: result.communicationId ?? null },
        };
      } catch (err) {
        return {
          summary: "Acknowledgement failed (non-fatal)",
          data: { status: "failed", communicationId: null, error: err instanceof Error ? err.message.slice(0, 120) : "unknown" },
        };
      }
    },
  );
}

export async function parseResumeStep(input: {
  organizationId: string;
  workflowId: string;
  documentId: string;
}) {
  "use step";
  return runTrackedStep<{ documentId: string; candidateId: string; status: string; skills: number }>(
    input.organizationId,
    input.workflowId,
    "parse_resume",
    { agentName: "resume_parsing", inputPayload: { documentId: input.documentId } },
    async () => {
      const [doc] = await withOrgTx(input.organizationId, async (tx) =>
        tx
          .select({ parsingStatus: resumeDocuments.parsingStatus, candidateId: resumeDocuments.candidateId })
          .from(resumeDocuments)
          .where(and(eq(resumeDocuments.organizationId, input.organizationId), eq(resumeDocuments.id, input.documentId)))
          .limit(1),
      );
      if (!doc) throw errors.notFound("Resume document");
      if (doc.parsingStatus === "pending_upload" || doc.parsingStatus === "rejected") {
        return {
          summary: `Skipped parsing (${doc.parsingStatus})`,
          data: { documentId: input.documentId, candidateId: doc.candidateId, status: doc.parsingStatus, skills: 0 },
        };
      }
      const result = await runResumeParsingAgent({
        organizationId: input.organizationId,
        documentId: input.documentId,
        workflowId: input.workflowId,
        userId: null,
      });
      return {
        summary: `Resume ${result.status}`,
        data: {
          documentId: result.documentId,
          candidateId: result.candidateId,
          status: result.status,
          skills: result.skills,
        },
      };
    },
  );
}

export async function matchApplicationStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "generate_match",
    { agentName: "candidate_matching", inputPayload: { applicationId: input.applicationId } },
    async () => {
      const result = await runMatchingAgent({
        organizationId: input.organizationId,
        applicationId: input.applicationId,
        workflowId: input.workflowId,
        userId: null,
      });
      return {
        summary: `Match score ${result.overallScore}`,
        data: {
          applicationId: result.applicationId,
          matchId: result.matchId,
          overallScore: result.overallScore,
          modelVersion: result.modelVersion,
        },
      };
    },
  );
}

export async function screenApplicationStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "generate_screening",
    { agentName: "candidate_screening", inputPayload: { applicationId: input.applicationId } },
    async () => {
      await runScreeningAgent({
        organizationId: input.organizationId,
        applicationId: input.applicationId,
        workflowId: input.workflowId,
        userId: null,
      });
      return {
        summary: "Screening summary generated",
        data: { applicationId: input.applicationId, ok: true },
      };
    },
  );
}

export async function notifyNewApplicationStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "notify_recruiter",
    { inputPayload: { applicationId: input.applicationId } },
    async () => {
      const info = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select({
            candidateName: candidates.fullName,
            jobTitle: jobs.title,
            hiringManagerId: jobs.hiringManagerId,
          })
          .from(applications)
          .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
          .innerJoin(candidates, and(eq(candidates.organizationId, applications.organizationId), eq(candidates.id, applications.candidateId)))
          .where(and(eq(applications.organizationId, input.organizationId), eq(applications.id, input.applicationId)))
          .limit(1);
        return row ?? null;
      });
      if (!info) return { summary: "Application not found for notification", data: { notified: 0 } };
      const notified = await notifyRecruiters(input.organizationId, {
        title: `New application: ${info.candidateName}`,
        message: `${info.candidateName} applied for ${info.jobTitle}. Review the profile, match evidence and screening summary.`,
        notificationType: "new_application",
        hiringManagerId: info.hiringManagerId,
        relatedEntityType: "application",
        relatedEntityId: input.applicationId,
      });
      return { summary: `Notified ${notified} recruiter(s)`, data: { notified } };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Resume processing                                                           */
/* -------------------------------------------------------------------------- */

export async function matchCandidateApplicationsStep(input: {
  organizationId: string;
  workflowId: string;
  candidateId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "rematch_candidate_applications",
    { agentName: "candidate_matching", inputPayload: { candidateId: input.candidateId } },
    async () => {
      const appIds = await withOrgTx(input.organizationId, async (tx) => {
        const rows = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(
            and(
              eq(applications.organizationId, input.organizationId),
              eq(applications.candidateId, input.candidateId),
              inArray(applications.status, ["active", "hired"]),
            ),
          );
        return rows.map((r) => r.id);
      });
      let matched = 0;
      for (const applicationId of appIds) {
        try {
          await runMatchingAgent({
            organizationId: input.organizationId,
            applicationId,
            workflowId: input.workflowId,
            userId: null,
          });
          matched += 1;
        } catch (err) {
          console.warn("[workflow] rematch failed", applicationId, err instanceof Error ? err.message : "unknown");
        }
      }
      return { summary: `Recalculated ${matched} application match(es)`, data: { candidateId: input.candidateId, matched } };
    },
  );
}

export async function notifyResumeProcessedStep(input: {
  organizationId: string;
  workflowId: string;
  documentId: string;
  candidateId: string;
  status: string;
  skills: number;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "notify_resume_processed",
    { inputPayload: { documentId: input.documentId } },
    async () => {
      if (input.status !== "parsed") {
        return { summary: `Resume status ${input.status}; no notification`, data: { notified: 0 } };
      }
      const info = await withOrgTx(input.organizationId, async (tx) => {
        const [cand] = await tx
          .select({ fullName: candidates.fullName })
          .from(candidates)
          .where(and(eq(candidates.organizationId, input.organizationId), eq(candidates.id, input.candidateId)))
          .limit(1);
        const appRows = await tx
          .select({ hiringManagerId: jobs.hiringManagerId })
          .from(applications)
          .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
          .where(and(eq(applications.organizationId, input.organizationId), eq(applications.candidateId, input.candidateId)))
          .limit(1);
        return { name: cand?.fullName ?? "Candidate", hiringManagerId: appRows[0]?.hiringManagerId ?? null };
      });
      if (info.name === "Candidate" && input.skills === 0) return { summary: "No notification", data: { notified: 0 } };
      const notified = await notifyRecruiters(input.organizationId, {
        title: `Resume processed: ${info.name}`,
        message: `Resume parsing completed with ${input.skills} skill(s) extracted. Review the parsed profile and updated matches.`,
        notificationType: "resume_parsed",
        hiringManagerId: info.hiringManagerId,
        relatedEntityType: "candidate",
        relatedEntityId: input.candidateId,
      });
      return { summary: `Notified ${notified}`, data: { notified } };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Job intelligence                                                            */
/* -------------------------------------------------------------------------- */

export async function prepareJobApprovalStep(input: {
  organizationId: string;
  workflowId: string;
  jobId: string;
  trigger: string;
}) {
  "use step";
  return runTrackedStep<{ jobId: string; approvalId: string | null }>(
    input.organizationId,
    input.workflowId,
    "analyze_job_description",
    { agentName: "job_description_intelligence", inputPayload: { jobId: input.jobId } },
    async () => {
      const staff = await getSystemStaffContext(input.organizationId);
      const analysis = await analyzeJobDescription(staff, input.jobId);
      const job = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.organizationId, input.organizationId), eq(jobs.id, input.jobId)))
          .limit(1);
        return row ?? null;
      });
      if (!job) throw errors.notFound("Job");

      if (input.trigger !== "job.created" || job.status !== "draft") {
        return {
          summary: `Job analyzed (${analysis.requiredSkills.length} skills, ${analysis.missingInformation.length} gaps)`,
          data: { jobId: input.jobId, approvalId: null },
        };
      }

      const payload = {
        jobId: job.id,
        description: job.description.trim().length < 20 ? analysis.summary : job.description,
        responsibilities: analysis.responsibilities,
        requiredSkills: analysis.requiredSkills,
        preferredSkills: analysis.preferredSkills,
        educationRequirements: analysis.educationRequirements,
        minExperience: analysis.minExperience,
        maxExperience: analysis.maxExperience,
      };
      const changed =
        JSON.stringify(job.requiredSkills) !== JSON.stringify(payload.requiredSkills) ||
        JSON.stringify(job.preferredSkills) !== JSON.stringify(payload.preferredSkills) ||
        JSON.stringify(job.responsibilities) !== JSON.stringify(payload.responsibilities);
      if (!changed) {
        return { summary: "Job requirements already match analysis", data: { jobId: input.jobId, approvalId: null } };
      }
      const approval = await createApprovalRequest({
        organizationId: input.organizationId,
        workflowId: input.workflowId,
        actionType: "APPLY_JOB_REQUIREMENTS",
        payload,
        requestedBy: null,
        expiresInHours: 72,
      });
      return {
        summary: `Approval requested to apply analyzed requirements`,
        data: { jobId: input.jobId, approvalId: approval.id },
      };
    },
  );
}

export async function executeApprovedActionStep(input: {
  organizationId: string;
  workflowId: string;
  approvalId: string;
  approvedBy?: string | null;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "execute_approved_action",
    { inputPayload: { approvalId: input.approvalId } },
    async () => {
      const result = await executeApprovedAction(input.organizationId, input.approvalId, input.approvedBy ?? null);
      return {
        summary: `Approval ${result.approval.status}`,
        data: { approvalId: input.approvalId, status: result.approval.status },
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Stage-change / follow-up email approvals                                    */
/* -------------------------------------------------------------------------- */

async function prepareEmailApprovalForApplication(
  organizationId: string,
  workflowId: string,
  applicationId: string,
  purpose: EmailPurpose,
  customInstruction?: string,
): Promise<{ approvalId: string | null; communicationId: string | null }> {
  const draft = await createApplicationEmailDraft({
    organizationId,
    applicationId,
    purpose,
    customInstruction: customInstruction ?? null,
  });
  if (!draft) return { approvalId: null, communicationId: null };
  const approval = await createApprovalRequest({
    organizationId,
    workflowId,
    actionType: "SEND_EMAIL",
    payload: {
      communicationId: draft.communicationId,
      applicationId,
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
    },
    requestedBy: null,
    expiresInHours: 72,
  });
  return { approvalId: approval.id, communicationId: draft.communicationId };
}

export async function prepareStageChangeEmailStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "prepare_stage_change_email",
    { inputPayload: { applicationId: input.applicationId } },
    async () => {
      const app = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select({ currentStage: applications.currentStage, status: applications.status })
          .from(applications)
          .where(and(eq(applications.organizationId, input.organizationId), eq(applications.id, input.applicationId)))
          .limit(1);
        return row ?? null;
      });
      if (!app) throw errors.notFound("Application");
      const purposeMap: Record<string, EmailPurpose> = {
        rejected: "rejection",
        offer: "offer",
        offer_pending: "offer",
        screening: "status_update",
      };
      const purpose = purposeMap[app.currentStage];
      if (!purpose) {
        return { summary: "No candidate email required for this stage", data: { approvalId: null, communicationId: null } };
      }
      const result = await prepareEmailApprovalForApplication(
        input.organizationId,
        input.workflowId,
        input.applicationId,
        purpose,
      );
      return {
        summary: result.approvalId ? `Draft prepared (${purpose}) and approval requested` : "Candidate opted out or no draft",
        data: result,
      };
    },
  );
}

export async function prepareFollowUpEmailStep(input: {
  organizationId: string;
  workflowId: string;
  applicationId: string;
  reason: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "prepare_followup_email",
    { inputPayload: { applicationId: input.applicationId } },
    async () => {
      const result = await prepareEmailApprovalForApplication(
        input.organizationId,
        input.workflowId,
        input.applicationId,
        "follow_up",
        input.reason,
      );
      return {
        summary: result.approvalId ? "Follow-up draft prepared and approval requested" : "No follow-up draft created",
        data: result,
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Interview workflows                                                         */
/* -------------------------------------------------------------------------- */

export async function prepareInterviewApprovalsStep(input: {
  organizationId: string;
  workflowId: string;
  interviewId: string;
  event: string;
}) {
  "use step";
  return runTrackedStep<{ waitApprovalId: string | null; invitationApprovalId: string | null; calendarApprovalId: string | null; interviewId: string }>(
    input.organizationId,
    input.workflowId,
    "prepare_interview_approvals",
    { inputPayload: { interviewId: input.interviewId } },
    async () => {
      const interview = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select()
          .from(interviews)
          .where(and(eq(interviews.organizationId, input.organizationId), eq(interviews.id, input.interviewId)))
          .limit(1);
        return row ?? null;
      });
      if (!interview) throw errors.notFound("Interview");
      if (interview.status === "cancelled") {
        return {
          summary: "Interview cancelled; no approvals created",
          data: { waitApprovalId: null, invitationApprovalId: null, calendarApprovalId: null, interviewId: interview.id },
        };
      }

      const calendarApproval = await createApprovalRequest({
        organizationId: input.organizationId,
        workflowId: input.workflowId,
        actionType: "CREATE_CALENDAR_EVENT",
        payload: { interviewId: interview.id },
        requestedBy: null,
        expiresInHours: 48,
      });

      const draft = await createInterviewEmailDraft({
        organizationId: input.organizationId,
        interviewId: interview.id,
        purpose: "interview_invitation",
      });
      let invitationApprovalId: string | null = null;
      if (draft) {
        const approval = await createApprovalRequest({
          organizationId: input.organizationId,
          workflowId: input.workflowId,
          actionType: "SEND_EMAIL",
          payload: {
            communicationId: draft.communicationId,
            applicationId: interview.applicationId,
            to: draft.to,
            subject: draft.subject,
            body: draft.body,
          },
          requestedBy: null,
          expiresInHours: 48,
        });
        invitationApprovalId = approval.id;
      }
      return {
        summary: "Interview calendar event and invitation approvals requested",
        data: {
          waitApprovalId: invitationApprovalId ?? calendarApproval.id,
          invitationApprovalId,
          calendarApprovalId: calendarApproval.id,
          interviewId: interview.id,
        },
      };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Interview feedback                                                          */
/* -------------------------------------------------------------------------- */

export async function summarizeFeedbackStep(input: {
  organizationId: string;
  workflowId: string;
  interviewId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "summarize_feedback",
    { agentName: "interview_feedback_summary", inputPayload: { interviewId: input.interviewId } },
    async () => {
      const result = await runFeedbackSummaryAgent({
        organizationId: input.organizationId,
        interviewId: input.interviewId,
        workflowId: input.workflowId,
        userId: null,
      });
      return {
        summary: "Feedback summarized",
        data: { summaryId: result.summaryId, interviewId: input.interviewId },
      };
    },
  );
}

export async function notifyFeedbackSummaryStep(input: {
  organizationId: string;
  workflowId: string;
  interviewId: string;
}) {
  "use step";
  return runTrackedStep(
    input.organizationId,
    input.workflowId,
    "notify_feedback_summary",
    { inputPayload: { interviewId: input.interviewId } },
    async () => {
      const info = await withOrgTx(input.organizationId, async (tx) => {
        const [row] = await tx
          .select({
            jobTitle: jobs.title,
            candidateName: candidates.fullName,
            hiringManagerId: jobs.hiringManagerId,
          })
          .from(interviews)
          .innerJoin(applications, and(eq(applications.organizationId, interviews.organizationId), eq(applications.id, interviews.applicationId)))
          .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
          .innerJoin(candidates, and(eq(candidates.organizationId, applications.organizationId), eq(candidates.id, applications.candidateId)))
          .where(and(eq(interviews.organizationId, input.organizationId), eq(interviews.id, input.interviewId)))
          .limit(1);
        return row ?? null;
      });
      if (!info) return { summary: "No interview found for notification", data: { notified: 0 } };
      const notified = await notifyRecruiters(input.organizationId, {
        title: `Interview feedback submitted: ${info.candidateName}`,
        message: `Feedback for ${info.candidateName} (${info.jobTitle}) was summarized. Review strengths, concerns and follow-up questions.`,
        notificationType: "interview_feedback",
        hiringManagerId: info.hiringManagerId,
        relatedEntityType: "interview",
        relatedEntityId: input.interviewId,
      });
      return { summary: `Notified ${notified}`, data: { notified } };
    },
  );
}
