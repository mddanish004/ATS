import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  auditLogs,
  candidates,
  interviews as interviewsAlias,
  jobs,
  organizations,
} from "@/db/schema";
import { computeMatch } from "@/agents/matching/engine";
import { runScreeningAgent, getLatestScreeningSummary } from "@/agents/screening";
import { generateJobDescription } from "@/agents/job-description";
import { createApplicationEmailDraft } from "@/server/services/communication-service";
import {
  createApprovalRequest,
  decideApproval,
  listApprovals,
} from "@/server/services/approvals-service";
import { getAnalyticsInsights } from "@/server/services/analytics-service";
import {
  getApplicationDetails,
  listApplications,
} from "@/server/services/applications-service";
import {
  getCandidateDetails,
} from "@/server/services/candidates-service";
import { listJobs, getJobDetails } from "@/server/services/jobs-service";
import {
  createInterview,
  generateInterviewQuestions,
  getInterviewerAvailability,
  listInterviews,
} from "@/server/services/interview-service";
import { interviewCreateSchema } from "@/server/services/interview-service";
import { withOrgTx } from "@/server/db";
import type { StaffContext } from "@/server/auth/guards";
import { can, type Permission } from "@/server/auth/permissions";
import { isAppError } from "@/lib/errors";

export type ToolContext = {
  staff: StaffContext;
  requestId: string;
  page?: string;
  jobId?: string;
  candidateId?: string;
  applicationId?: string;
};

export type ToolExecutionResult = {
  ok: boolean;
  tool: string;
  data?: unknown;
  error?: string;
  latencyMs: number;
};

type ToolDef = {
  name: string;
  description: string;
  permission: Permission | null;
  schema: z.ZodTypeAny;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<Record<string, unknown>>;
};

const emptyArgs = z.object({}).strict();

/* -------------------------------------------------------------------------- */
/* Lookup helpers                                                              */
/* -------------------------------------------------------------------------- */

async function resolveJobByTitle(staff: StaffContext, query: string) {
  const result = await listJobs(staff, {
    page: 1,
    pageSize: 10,
    status: "all",
    search: query,
    sort: "created_at",
    order: "desc",
  });
  if (result.items.length === 0) return null;
  const lowered = query.toLowerCase();
  const exact = result.items.find((j) => j.title.toLowerCase() === lowered);
  const contains = result.items.find(
    (j) => lowered.includes(j.title.toLowerCase()) || j.title.toLowerCase().includes(lowered),
  );
  const picked = exact ?? contains ?? result.items[0];
  return picked ?? null;
}

async function loadScopedJobAndCandidates(staff: StaffContext, jobId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, staff.organizationId), eq(jobs.id, jobId)))
      .limit(1);
    if (!job) return null;
    if (staff.role === "hiring_manager" && job.hiringManagerId !== staff.userId) return null;
    const [org] = await tx
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, staff.organizationId))
      .limit(1);
    const appRows = await tx
      .select({ application: applications, candidate: candidates })
      .from(applications)
      .innerJoin(
        candidates,
        and(eq(candidates.organizationId, applications.organizationId), eq(candidates.id, applications.candidateId)),
      )
      .where(
        and(
          eq(applications.organizationId, staff.organizationId),
          eq(applications.jobId, jobId),
          inArray(applications.status, ["active", "hired"]),
        ),
      )
      .limit(60);
    const matchRows = await tx.execute(sql`
      select application_id, overall_score
      from candidate_job_matches
      where organization_id = ${staff.organizationId} and job_id = ${jobId}
    `);
    const matchMap = new Map(
      (matchRows.rows as Array<{ application_id: string; overall_score: string }>).map((r) => [
        r.application_id,
        Number(r.overall_score),
      ]),
    );
    return { job, settings: org?.settings ?? {}, appRows, matchMap };
  });
}

async function searchCandidatesForJob(
  staff: StaffContext,
  jobId: string,
  limit: number,
): Promise<Record<string, unknown> | null> {
  const loaded = await loadScopedJobAndCandidates(staff, jobId);
  if (!loaded) return null;
  const { job, settings, appRows, matchMap } = loaded;
  const scored = appRows.map(({ application, candidate }) => {
    const stored = matchMap.get(application.id);
    let overall = stored ?? null;
    let matchedSkills: string[] = [];
    let summary = "";
    if (overall === null) {
      const parsed = (candidate.profileData as { parsed?: import("@/db/schema").ParsedResumeData } | null)?.parsed ?? null;
      const preview = computeMatch(
        {
          title: job.title,
          description: job.description,
          responsibilities: job.responsibilities,
          requiredSkills: job.requiredSkills,
          preferredSkills: job.preferredSkills,
          educationRequirements: job.educationRequirements,
          minExperience: job.minExperience,
          maxExperience: job.maxExperience,
        },
        {
          fullName: candidate.fullName,
          headline: candidate.headline,
          summary: candidate.summary,
          totalExperienceYears:
            candidate.totalExperienceYears !== null ? Number(candidate.totalExperienceYears) : null,
          skills: candidate.skills.map((s) => ({ name: s.name, evidence: s.evidence })),
          experiences: (parsed?.work_experience ?? []).map((e) => ({
            companyName: e.company,
            jobTitle: e.job_title,
            description: e.description,
          })),
          parsed,
        },
        settings,
      );
      overall = preview.overallScore;
      matchedSkills = preview.matchedSkills;
      summary = preview.summary;
    }
    return {
      applicationId: application.id,
      candidateId: candidate.id,
      candidateName: candidate.fullName,
      headline: candidate.headline,
      currentStage: application.currentStage,
      overallScore: Number(overall.toFixed(1)),
      matchedSkills,
      summary: summary || undefined,
    };
  });
  scored.sort((a, b) => b.overallScore - a.overallScore);
  return {
    jobId: job.id,
    jobTitle: job.title,
    totalApplications: appRows.length,
    candidates: scored.slice(0, limit),
    scoringNote: "Scores are explainable recommendations based on stored resume evidence; recruiter review required.",
  };
}

/* -------------------------------------------------------------------------- */
/* Tool definitions                                                            */
/* -------------------------------------------------------------------------- */

const TOOLS: Record<string, ToolDef> = {
  list_pending_approvals: {
    name: "list_pending_approvals",
    description: "List pending approval requests in the organization.",
    permission: "decide_approvals",
    schema: emptyArgs,
    async execute(_args, ctx) {
      const result = await listApprovals(ctx.staff, { page: 1, pageSize: 20, status: "pending" });
      return {
        approvals: result.items.map((a) => ({
          approvalId: a.id,
          actionType: a.actionType,
          createdAt: a.createdAt,
          expiresAt: a.expiresAt,
          payload: a.actionPayload,
        })),
        total: result.total,
      };
    },
  },

  get_pending_tasks: {
    name: "get_pending_tasks",
    description: "Summarize pending recruiter tasks: approvals, new applications, overdue interviews and feedback.",
    permission: "use_copilot",
    schema: emptyArgs,
    async execute(_args, ctx) {
      const [approvals, appliedApps, upcoming, feedbackPending] = await Promise.all([
        listApprovals(ctx.staff, { page: 1, pageSize: 10, status: "pending" }).catch(() => null),
        listApplications(ctx.staff, { page: 1, pageSize: 10, stage: "applied", status: "active" }),
        listInterviews(ctx.staff, { page: 1, pageSize: 10, status: "scheduled", upcoming: "true" }),
        listApplications(ctx.staff, { page: 1, pageSize: 10, stage: "interview", status: "active" }),
      ]);
      return {
        pendingApprovals: approvals ? approvals.total : "restricted",
        applicationsAwaitingReview: appliedApps.total,
        applicationsAwaitingReviewSample: appliedApps.items.slice(0, 5).map((a) => ({
          applicationId: a.id,
          candidateName: a.candidateName,
          jobTitle: a.jobTitle,
          appliedAt: a.appliedAt,
        })),
        upcomingInterviews: upcoming.total,
        inInterviewStage: feedbackPending.total,
        note: "Use the Interviews page to see which completed interviews are awaiting feedback.",
      };
    },
  },

  search_candidates: {
    name: "search_candidates",
    description: "Find candidates for a job ranked by explainable match score.",
    permission: "view_candidates",
    schema: z
      .object({
        jobTitle: z.string().trim().min(1).max(150).optional(),
        jobId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(25).default(6),
      })
      .refine((v) => v.jobTitle || v.jobId, { message: "jobTitle or jobId required" }),
    async execute(args, ctx) {
      let jobId = (args.jobId as string | undefined) ?? ctx.jobId ?? null;
      if (!jobId && typeof args.jobTitle === "string") {
        const job = await resolveJobByTitle(ctx.staff, args.jobTitle);
        if (!job) {
          const all = await listJobs(ctx.staff, { page: 1, pageSize: 10, status: "all", sort: "created_at", order: "desc" });
          return {
            candidates: [],
            message: "No job matched that title.",
            availableJobs: all.items.map((j) => ({ jobId: j.id, title: j.title, status: j.status })),
          };
        }
        jobId = job.id;
      }
      if (!jobId) return { candidates: [], message: "Specify a job title or open a job first." };
      const result = await searchCandidatesForJob(ctx.staff, jobId, Number(args.limit ?? 6));
      if (!result) return { candidates: [], message: "Job not found or not accessible." };
      return result;
    },
  },

  get_candidate_profile: {
    name: "get_candidate_profile",
    description: "Get a structured candidate profile summary.",
    permission: "view_candidates",
    schema: z.object({ candidateId: z.string().uuid().optional() }),
    async execute(args, ctx) {
      const candidateId = (args.candidateId as string | undefined) ?? ctx.candidateId;
      if (!candidateId) return { error: "candidateId is required" };
      const details = await getCandidateDetails(ctx.staff, candidateId);
      return {
        candidateId: details.candidate.id,
        fullName: details.candidate.fullName,
        email: details.candidate.email,
        headline: details.candidate.headline,
        location: details.candidate.location,
        totalExperienceYears: details.candidate.totalExperienceYears,
        skills: details.candidate.skills,
        experiences: details.experiences.map((e) => ({ company: e.companyName, title: e.jobTitle, start: e.startDate, end: e.endDate })),
        education: details.education.map((e) => ({ institution: e.institution, degree: e.degree, field: e.fieldOfStudy })),
        applications: details.applications.map((a) => ({ applicationId: a.id, jobTitle: a.jobTitle, stage: a.currentStage, score: a.overallScore })),
      };
    },
  },

  get_application_details: {
    name: "get_application_details",
    description: "Get application status, job, candidate and match summary.",
    permission: "view_candidates",
    schema: z.object({ applicationId: z.string().uuid().optional() }),
    async execute(args, ctx) {
      const applicationId = (args.applicationId as string | undefined) ?? ctx.applicationId;
      if (!applicationId) return { error: "applicationId is required" };
      const details = await getApplicationDetails(ctx.staff, applicationId);
      return {
        applicationId: details.application.id,
        stage: details.application.currentStage,
        status: details.application.status,
        appliedAt: details.application.appliedAt,
        job: { id: details.job.id, title: details.job.title },
        candidate: details.candidate ? { id: details.candidate.id, fullName: details.candidate.fullName, headline: details.candidate.headline } : null,
        match: details.match
          ? {
              score: details.match.overallScore,
              dimensions: details.match.dimensionScores,
              matchedSkills: details.match.matchedSkills,
              missingEvidence: details.match.missingEvidence,
              summary: details.match.explanations.summary,
            }
          : null,
      };
    },
  },

  get_candidate_screening: {
    name: "get_candidate_screening",
    description: "Get or generate the screening summary for an application.",
    permission: "review_matches",
    schema: z.object({ applicationId: z.string().uuid().optional() }),
    async execute(args, ctx) {
      const applicationId = (args.applicationId as string | undefined) ?? ctx.applicationId;
      if (!applicationId) return { error: "applicationId is required" };
      await getApplicationDetails(ctx.staff, applicationId);
      let summary = await getLatestScreeningSummary(ctx.staff, applicationId);
      if (!summary) {
        summary = await runScreeningAgent({
          organizationId: ctx.staff.organizationId,
          applicationId,
          userId: ctx.staff.userId,
        });
      }
      return {
        applicationId,
        summary: summary.summary,
        relevantExperience: summary.relevant_experience,
        skillEvidence: summary.skill_evidence,
        questionsForReview: summary.questions_for_review,
        concernsRequiringVerification: summary.concerns_requiring_verification,
        factualEvidenceNote: summary.factual_evidence_note,
      };
    },
  },

  generate_job_description: {
    name: "generate_job_description",
    description: "Generate a suggested job description for an existing job without publishing it.",
    permission: "create_jobs",
    schema: z.object({
      jobId: z.string().uuid().optional(),
      prompt: z.string().trim().max(1500).optional(),
    }),
    async execute(args, ctx) {
      let jobId = (args.jobId as string | undefined) ?? ctx.jobId ?? null;
      if (!jobId && typeof args.prompt === "string") {
        const job = await resolveJobByTitle(ctx.staff, args.prompt.slice(0, 60));
        jobId = job?.id ?? null;
      }
      if (!jobId) return { error: "Open a job or provide jobId to generate a description." };
      const suggestion = await generateJobDescription(ctx.staff, jobId, {
        prompt: args.prompt as string | undefined,
        apply: false,
      });
      return {
        jobId,
        summary: suggestion.summary,
        requiredSkills: suggestion.requiredSkills,
        preferredSkills: suggestion.preferredSkills,
        missingInformation: suggestion.missingInformation,
        wordingIssues: suggestion.wordingIssues,
        note: "Draft only. Edit and save the job before publishing; changes are never auto-published.",
      };
    },
  },

  list_recent_applications: {
    name: "list_recent_applications",
    description: "List the most recent applications in scope.",
    permission: "view_candidates",
    schema: z.object({ limit: z.coerce.number().int().min(1).max(20).default(8) }),
    async execute(args, ctx) {
      const result = await listApplications(ctx.staff, { page: 1, pageSize: Number(args.limit ?? 8) });
      return {
        total: result.total,
        applications: result.items.map((a) => ({
          applicationId: a.id,
          candidateName: a.candidateName,
          jobTitle: a.jobTitle,
          stage: a.currentStage,
          status: a.status,
          appliedAt: a.appliedAt,
          matchScore: a.overallScore,
        })),
      };
    },
  },

  draft_application_emails: {
    name: "draft_application_emails",
    description: "Create email drafts and pending approval requests for specific applications.",
    permission: "use_copilot",
    schema: z.object({
      applicationIds: z.array(z.string().uuid()).min(1).max(10),
      purpose: z.enum(["interview_invitation", "follow_up", "status_update", "offer", "rejection"]),
      instruction: z.string().trim().max(800).optional(),
    }),
    async execute(args, ctx) {
      const ids = args.applicationIds as string[];
      const purpose = args.purpose as "interview_invitation" | "follow_up" | "status_update" | "offer" | "rejection";
      const approvals: Array<Record<string, unknown>> = [];
      for (const applicationId of ids) {
        await getApplicationDetails(ctx.staff, applicationId);
        const draft = await createApplicationEmailDraft({
          organizationId: ctx.staff.organizationId,
          applicationId,
          purpose,
          customInstruction: (args.instruction as string | undefined) ?? null,
        });
        if (!draft) {
          approvals.push({ applicationId, status: "skipped", reason: "Candidate opted out of communications" });
          continue;
        }
        const approval = await createApprovalRequest({
          organizationId: ctx.staff.organizationId,
          actionType: "SEND_EMAIL",
          payload: {
            communicationId: draft.communicationId,
            applicationId,
            to: draft.to,
            subject: draft.subject,
            body: draft.body,
          },
          requestedBy: ctx.staff.userId,
          expiresInHours: 72,
        });
        approvals.push({
          approvalId: approval.id,
          applicationId,
          to: draft.to,
          subject: draft.subject,
          body: draft.body,
          status: approval.status,
        });
      }
      return {
        purpose,
        drafts: approvals,
        note: "Nothing has been sent. Each draft requires human approval before delivery.",
      };
    },
  },

  propose_interview_schedule: {
    name: "propose_interview_schedule",
    description: "Create an approval request to schedule an interview.",
    permission: "schedule_interviews",
    schema: interviewCreateSchema,
    async execute(args, ctx) {
      const parsed = interviewCreateSchema.parse(args);
      await getApplicationDetails(ctx.staff, parsed.applicationId);
      const approval = await createApprovalRequest({
        organizationId: ctx.staff.organizationId,
        actionType: "SCHEDULE_INTERVIEW",
        payload: parsed as unknown as Record<string, unknown>,
        requestedBy: ctx.staff.userId,
        expiresInHours: 72,
      });
      return {
        approvalId: approval.id,
        status: approval.status,
        interviewType: parsed.interviewType,
        scheduledStart: parsed.scheduledStart,
        scheduledEnd: parsed.scheduledEnd,
        note: "Interview will be created only after approval.",
      };
    },
  },

  get_interviewer_availability: {
    name: "get_interviewer_availability",
    description: "Get available interview slots for a date range.",
    permission: "schedule_interviews",
    schema: z.object({
      interviewerId: z.string().uuid().optional(),
      startDate: z.string().min(1),
      endDate: z.string().min(1),
      timezone: z.string().default("UTC"),
    }),
    async execute(args, ctx) {
      const availability = await getInterviewerAvailability(ctx.staff, {
        interviewerId: (args.interviewerId as string | undefined) ?? undefined,
        startDate: String(args.startDate),
        endDate: String(args.endDate),
        timezone: String(args.timezone ?? "UTC"),
      });
      return { ...availability, slots: availability.slots.slice(0, 12) };
    },
  },

  propose_stage_change: {
    name: "propose_stage_change",
    description: "Create an approval request to change an application stage.",
    permission: "manage_applications",
    schema: z.object({
      applicationId: z.string().uuid(),
      newStage: z.enum(["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn", "resume_review", "recruiter_review", "hiring_manager_review", "technical_interview", "final_interview", "offer_pending"]),
      reason: z.string().trim().max(500).optional(),
    }),
    async execute(args, ctx) {
      await getApplicationDetails(ctx.staff, args.applicationId as string);
      const approval = await createApprovalRequest({
        organizationId: ctx.staff.organizationId,
        actionType: "CHANGE_APPLICATION_STAGE",
        payload: {
          applicationId: args.applicationId,
          newStage: args.newStage,
          reason: args.reason ?? "AI-recommended stage transition",
        },
        requestedBy: ctx.staff.userId,
        expiresInHours: 72,
      });
      return { approvalId: approval.id, status: approval.status, newStage: args.newStage };
    },
  },

  decide_approval: {
    name: "decide_approval",
    description: "Approve or reject a pending approval request (executes only after approval).",
    permission: "decide_approvals",
    schema: z.object({
      approvalId: z.string().uuid(),
      decision: z.enum(["approve", "reject"]),
      reason: z.string().trim().max(500).optional(),
    }),
    async execute(args, ctx) {
      const result = await decideApproval(
        ctx.staff,
        args.approvalId as string,
        args.decision as "approve" | "reject",
        args.reason as string | undefined,
      );
      return {
        approvalId: args.approvalId,
        decision: args.decision,
        status: result.approval.status,
        executed: result.executed,
        pendingExecution: result.pendingExecution ?? false,
        executionResult: result.executionResult ?? null,
      };
    },
  },

  get_analytics_summary: {
    name: "get_analytics_summary",
    description: "Compute recruitment metrics and AI insights from stored ATS data.",
    permission: "view_analytics",
    schema: z.object({
      question: z.string().trim().max(500).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
    async execute(args, ctx) {
      const insight = await getAnalyticsInsights(ctx.staff, {
        question: args.question as string | undefined,
        from: args.from as string | undefined,
        to: args.to as string | undefined,
      });
      return {
        summary: insight.summary,
        bottlenecks: insight.bottlenecks,
        recommendations: insight.recommendations,
        limitations: insight.limitations,
        overview: insight.metrics.overview,
        funnel: insight.metrics.funnel,
      };
    },
  },

  generate_interview_questions: {
    name: "generate_interview_questions",
    description: "Generate a job-related interview question kit for an interview.",
    permission: "submit_feedback",
    schema: z.object({
      interviewId: z.string().uuid().optional(),
      applicationId: z.string().uuid().optional(),
    }),
    async execute(args, ctx) {
      let interviewId = (args.interviewId as string | undefined) ?? null;
      if (!interviewId) {
        const applicationId = (args.applicationId as string | undefined) ?? ctx.applicationId;
        if (!applicationId) return { error: "applicationId or interviewId is required" };
        await getApplicationDetails(ctx.staff, applicationId);
        const list = await listInterviews(ctx.staff, { page: 1, pageSize: 5, applicationId });
        interviewId = list.items[0]?.id ?? null;
        if (!interviewId) return { error: "No interview exists yet for this application. Schedule an interview first." };
      }
      const kit = await generateInterviewQuestions(ctx.staff, interviewId);
      return { interviewId, questions: kit.questions, evaluationRubric: kit.evaluationRubric };
    },
  },

  get_interview_feedback_pending: {
    name: "get_interview_feedback_pending",
    description: "List completed or past interviews that have no feedback submitted.",
    permission: "view_candidates",
    schema: emptyArgs,
    async execute(_args, ctx) {
      const rows = await withOrgTx(ctx.staff.organizationId, async (tx) => {
        return tx
          .select({
            interviewId: interviewsAlias.id,
            candidateName: sql<string>`(select c.full_name from candidates c where c.organization_id = ${ctx.staff.organizationId} and c.id = (select a.candidate_id from applications a where a.organization_id = ${ctx.staff.organizationId} and a.id = ${interviewsAlias.applicationId}))`,
            jobTitle: sql<string>`(select j.title from jobs j where j.organization_id = ${ctx.staff.organizationId} and j.id = (select a.job_id from applications a where a.organization_id = ${ctx.staff.organizationId} and a.id = ${interviewsAlias.applicationId}))`,
            scheduledStart: interviewsAlias.scheduledStart,
            status: interviewsAlias.status,
          })
          .from(interviewsAlias)
          .where(
            and(
              eq(interviewsAlias.organizationId, ctx.staff.organizationId),
              eq(interviewsAlias.status, "scheduled"),
              sql`${interviewsAlias.scheduledEnd} < now()`,
              sql`not exists (select 1 from interview_feedback f where f.organization_id = ${ctx.staff.organizationId} and f.interview_id = ${interviewsAlias.id})`,
            ),
          )
          .limit(10);
      });
      return { awaitingFeedback: rows };
    },
  },
};

export const TOOL_DEFINITIONS = TOOLS;

/**
 * Validates args, enforces role permission, executes the tool and records a
 * compact audit row (no personal data in audit payload).
 */
export async function executeTool(
  ctx: ToolContext,
  toolName: string,
  rawArgs: unknown,
): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const tool = TOOLS[toolName];
  if (!tool) {
    return { ok: false, tool: toolName, error: "Unknown tool", latencyMs: 0 };
  }
  if (tool.permission && !can(ctx.staff.role, tool.permission)) {
    return { ok: false, tool: toolName, error: "Your role is not permitted to use this tool", latencyMs: Date.now() - startedAt };
  }
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      tool: toolName,
      error: `Invalid tool arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
      latencyMs: Date.now() - startedAt,
    };
  }
  try {
    const data = await tool.execute(parsed.data as Record<string, unknown>, ctx);
    const latencyMs = Date.now() - startedAt;
    await logToolAudit(ctx, toolName, "success", latencyMs).catch(() => undefined);
    return { ok: true, tool: toolName, data, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = isAppError(err) ? `${err.code}: ${err.message}` : "Tool execution failed";
    await logToolAudit(ctx, toolName, "error", latencyMs).catch(() => undefined);
    return { ok: false, tool: toolName, error: message, latencyMs };
  }
}

async function logToolAudit(ctx: ToolContext, toolName: string, status: string, latencyMs: number) {
  await withOrgTx(ctx.staff.organizationId, async (tx) => {
    await tx.insert(auditLogs).values({
      organizationId: ctx.staff.organizationId,
      userId: ctx.staff.userId,
      actorType: "agent",
      action: `copilot.tool.${toolName}`.slice(0, 120),
      entityType: "copilot_tool",
      entityId: null,
      newValues: { status, latencyMs, requestId: ctx.requestId },
    });
  });
}

export { getJobDetails, createInterview };
