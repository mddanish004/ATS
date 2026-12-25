import "server-only";

import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  ALL_STAGES,
  applications,
  applicationStageHistory,
  candidateJobMatches,
  candidates,
  communications,
  interviews,
  jobs,
  resumeDocuments,
  users,
  type Application,
  type ApplicationStatus,
  type Stage,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import type { SessionUser } from "@/server/auth/auth";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withContextTx, withOrgTx, type Tx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";
import { runMatchingAgent } from "@/agents/matching";

export const stageEnum = z.enum(ALL_STAGES);

export const applicationCreateSchema = z.object({
  candidateId: z.string().uuid(),
  jobId: z.string().uuid(),
  resumeDocumentId: z.string().uuid().optional(),
  source: z.string().trim().max(100).default("recruiter"),
});

export const applicationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  stage: z.string().trim().max(50).optional(),
  status: z.enum(["active", "hired", "rejected", "withdrawn"]).optional(),
  jobId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
});

export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;

export const stageTransitionSchema = z.object({
  newStage: stageEnum,
  reason: z.string().trim().max(1000).optional(),
});

export const candidateApplySchema = z.object({
  jobId: z.string().uuid(),
  resumeDocumentId: z.string().uuid(),
});

async function getScopedApplication(tx: Tx, staff: StaffContext, applicationId: string) {
  const [row] = await tx
    .select({
      application: applications,
      job: jobs,
    })
    .from(applications)
    .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
    .where(
      and(
        eq(applications.organizationId, staff.organizationId),
        eq(applications.id, applicationId),
      ),
    )
    .limit(1);
  if (!row) throw errors.notFound("Application");
  if (staff.role === "hiring_manager" && row.job.hiringManagerId !== staff.userId) {
    throw errors.forbidden("Hiring managers can only access applications for their assigned jobs");
  }
  return row;
}

export async function listApplications(staff: StaffContext, query: ApplicationListQuery) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions: SQL[] = [eq(applications.organizationId, staff.organizationId)];
    if (query.stage) conditions.push(eq(applications.currentStage, query.stage as Stage));
    if (query.status) conditions.push(eq(applications.status, query.status));
    if (query.jobId) conditions.push(eq(applications.jobId, query.jobId));
    if (query.candidateId) conditions.push(eq(applications.candidateId, query.candidateId));
    if (query.search) {
      const term = `%${query.search.replace(/[%_]/g, "\\$&")}%`;
      conditions.push(sql`(
        exists (select 1 from candidates c where c.organization_id = ${applications.organizationId} and c.id = ${applications.candidateId} and (c.full_name ilike ${term} or c.email ilike ${term}))
        or exists (select 1 from jobs j where j.organization_id = ${applications.organizationId} and j.id = ${applications.jobId} and j.title ilike ${term})
      )`);
    }
    if (staff.role === "hiring_manager") {
      conditions.push(eq(jobs.hiringManagerId, staff.userId));
    }
    const where = and(...conditions);
    const [countRow] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(applications)
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .where(where);

    const rows = await tx
      .select({
        id: applications.id,
        candidateId: applications.candidateId,
        candidateName: candidates.fullName,
        candidateEmail: candidates.email,
        candidateHeadline: candidates.headline,
        jobId: applications.jobId,
        jobTitle: jobs.title,
        currentStage: applications.currentStage,
        status: applications.status,
        source: applications.source,
        appliedAt: applications.appliedAt,
        resumeDocumentId: applications.resumeDocumentId,
        hiringManagerId: jobs.hiringManagerId,
        overallScore: candidateJobMatches.overallScore,
        matchId: candidateJobMatches.id,
        matchGeneratedAt: candidateJobMatches.generatedAt,
      })
      .from(applications)
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .innerJoin(candidates, and(eq(candidates.organizationId, applications.organizationId), eq(candidates.id, applications.candidateId)))
      .leftJoin(
        candidateJobMatches,
        and(
          eq(candidateJobMatches.organizationId, applications.organizationId),
          eq(candidateJobMatches.applicationId, applications.id),
        ),
      )
      .where(where)
      .orderBy(desc(applications.appliedAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const total = countRow?.n ?? 0;
    return {
      items: rows,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  });
}

export async function getPipelineSummary(staff: StaffContext) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions: SQL[] = [
      eq(applications.organizationId, staff.organizationId),
      eq(applications.status, "active"),
    ];
    if (staff.role === "hiring_manager") conditions.push(eq(jobs.hiringManagerId, staff.userId));
    const rows = await tx
      .select({ stage: applications.currentStage, count: sql<number>`count(*)::int` })
      .from(applications)
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .where(and(...conditions))
      .groupBy(applications.currentStage);
    return rows;
  });
}

export async function getApplicationDetails(staff: StaffContext, applicationId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const { application, job } = await getScopedApplication(tx, staff, applicationId);
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, staff.organizationId), eq(candidates.id, application.candidateId)))
      .limit(1);
    const resumeDoc = application.resumeDocumentId
      ? (
          await tx
            .select()
            .from(resumeDocuments)
            .where(
              and(
                eq(resumeDocuments.organizationId, staff.organizationId),
                eq(resumeDocuments.id, application.resumeDocumentId),
              ),
            )
            .limit(1)
        )[0] ?? null
      : null;
    const [match] = await tx
      .select()
      .from(candidateJobMatches)
      .where(
        and(
          eq(candidateJobMatches.organizationId, staff.organizationId),
          eq(candidateJobMatches.applicationId, applicationId),
        ),
      )
      .limit(1);
    const history = await tx
      .select()
      .from(applicationStageHistory)
      .where(
        and(
          eq(applicationStageHistory.organizationId, staff.organizationId),
          eq(applicationStageHistory.applicationId, applicationId),
        ),
      )
      .orderBy(desc(applicationStageHistory.createdAt));
    const interviewRows = await tx
      .select()
      .from(interviews)
      .where(
        and(eq(interviews.organizationId, staff.organizationId), eq(interviews.applicationId, applicationId)),
      )
      .orderBy(desc(interviews.scheduledStart));
    const commRows = await tx
      .select()
      .from(communications)
      .where(
        and(
          eq(communications.organizationId, staff.organizationId),
          eq(communications.applicationId, applicationId),
        ),
      )
      .orderBy(desc(communications.createdAt));
    return {
      application,
      job,
      candidate: candidate ?? null,
      resumeDocument: resumeDoc,
      match: match ?? null,
      history,
      interviews: interviewRows,
      communications: commRows,
    };
  });
}

/** Staff-created application (e.g., sourced candidate added to a job). */
export async function createApplication(
  staff: StaffContext,
  input: z.infer<typeof applicationCreateSchema>,
): Promise<Application> {
  assertCan(staff.role, "manage_applications");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, staff.organizationId), eq(jobs.id, input.jobId)))
      .limit(1);
    if (!job) throw errors.notFound("Job");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, staff.organizationId), eq(candidates.id, input.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    if (input.resumeDocumentId) {
      const [doc] = await tx
        .select({ id: resumeDocuments.id })
        .from(resumeDocuments)
        .where(
          and(
            eq(resumeDocuments.organizationId, staff.organizationId),
            eq(resumeDocuments.id, input.resumeDocumentId),
            eq(resumeDocuments.candidateId, candidate.id),
          ),
        )
        .limit(1);
      if (!doc) throw errors.notFound("Resume document");
    }

    const [existing] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(
        and(
          eq(applications.organizationId, staff.organizationId),
          eq(applications.candidateId, candidate.id),
          eq(applications.jobId, job.id),
          inArray(applications.status, ["active", "hired"]),
        ),
      )
      .limit(1);
    if (existing) throw errors.conflict("Candidate already has an active application for this job");

    const [application] = await tx
      .insert(applications)
      .values({
        organizationId: staff.organizationId,
        candidateId: candidate.id,
        jobId: job.id,
        currentStage: "applied",
        status: "active",
        resumeDocumentId: input.resumeDocumentId ?? null,
        source: input.source || "recruiter",
      })
      .returning();
    if (!application) throw errors.internal("Failed to create application");

    await tx.insert(applicationStageHistory).values({
      organizationId: staff.organizationId,
      applicationId: application.id,
      previousStage: null,
      newStage: "applied",
      reason: "Application created by staff",
      changedBy: staff.userId,
      changeSource: "recruiter",
    });
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.applicationSubmitted,
      entityType: "application",
      entityId: application.id,
      newValues: { candidateId: candidate.id, jobId: job.id, source: application.source },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.applicationSubmitted,
      entityType: "application",
      entityId: application.id,
    });
    return application;
  });
}

/** Candidate-submitted application from the public careers portal. */
export async function submitApplicationForCandidate(
  session: SessionUser,
  input: z.infer<typeof candidateApplySchema>,
): Promise<Application> {
  if (!session.emailVerified) throw errors.emailNotVerified();

  const job = await withContextTx({ publicRead: true }, async (tx) => {
    const [row] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, input.jobId), eq(jobs.status, "published"), sql`${jobs.deletedAt} is null`))
      .limit(1);
    return row ?? null;
  });
  if (!job) throw errors.notFound("Published job");
  if (job.deadline && job.deadline.getTime() < Date.now()) {
    throw errors.conflict("The application deadline for this job has passed");
  }

  return withOrgTx(
    job.organizationId,
    async (tx) => {
      const [candidate] = await tx
        .select()
        .from(candidates)
        .where(
          and(
            eq(candidates.organizationId, job.organizationId),
            eq(candidates.authUserId, session.authUserId),
          ),
        )
        .limit(1);
      if (!candidate) {
        throw errors.validation("Create your candidate profile with consent before applying");
      }
      if (!candidate.consentStatus) {
        throw errors.validation("Candidate consent is required before applying");
      }
      const [doc] = await tx
        .select()
        .from(resumeDocuments)
        .where(
          and(
            eq(resumeDocuments.organizationId, job.organizationId),
            eq(resumeDocuments.id, input.resumeDocumentId),
            eq(resumeDocuments.candidateId, candidate.id),
          ),
        )
        .limit(1);
      if (!doc) throw errors.notFound("Resume document");
      if (doc.parsingStatus === "pending_upload" || doc.parsingStatus === "rejected") {
        throw errors.validation("Resume upload is not complete yet");
      }

      const [existing] = await tx
        .select({ id: applications.id })
        .from(applications)
        .where(
          and(
            eq(applications.organizationId, job.organizationId),
            eq(applications.candidateId, candidate.id),
            eq(applications.jobId, job.id),
            inArray(applications.status, ["active", "hired"]),
          ),
        )
        .limit(1);
      if (existing) throw errors.conflict("You already have an active application for this job");

      const [application] = await tx
        .insert(applications)
        .values({
          organizationId: job.organizationId,
          candidateId: candidate.id,
          jobId: job.id,
          currentStage: "applied",
          status: "active",
          resumeDocumentId: doc.id,
          source: "careers_portal",
        })
        .returning();
      if (!application) throw errors.internal("Failed to submit application");

      await tx.insert(applicationStageHistory).values({
        organizationId: job.organizationId,
        applicationId: application.id,
        previousStage: null,
        newStage: "applied",
        reason: "Application submitted via careers portal",
        changedBy: null,
        changeSource: "candidate",
      });
      await recordAudit(tx, {
        organizationId: job.organizationId,
        actorType: "candidate",
        action: AUDIT.applicationSubmitted,
        entityType: "application",
        entityId: application.id,
        newValues: { candidateId: candidate.id, jobId: job.id, source: "careers_portal" },
      });
      await enqueueOutbox(tx, {
        organizationId: job.organizationId,
        eventType: OUTBOX_EVENTS.applicationSubmitted,
        entityType: "application",
        entityId: application.id,
      });
      return application;
    },
    { authUserId: session.authUserId },
  );
}

export async function transitionApplicationStage(
  staff: StaffContext,
  applicationId: string,
  input: z.infer<typeof stageTransitionSchema>,
  opts: { changeSource?: "recruiter" | "ai" | "automation"; approvalId?: string } = {},
): Promise<Application> {
  if (opts.changeSource !== "ai" && opts.changeSource !== "automation") {
    assertCan(staff.role, "manage_applications");
  }
  const source = opts.changeSource ?? "recruiter";
  return withOrgTx(staff.organizationId, async (tx) => {
    const { application, job } = await getScopedApplication(tx, staff, applicationId);
    if (application.currentStage === input.newStage) {
      throw errors.conflict(`Application is already in stage "${input.newStage}"`);
    }
    const isReopen =
      (application.currentStage === "rejected" || application.currentStage === "withdrawn") &&
      input.newStage === "applied";
    if ((application.currentStage === "rejected" || application.currentStage === "withdrawn") && !isReopen) {
      throw errors.conflict("Reopen a rejected or withdrawn application to Applied before moving it");
    }
    if (isReopen && staff.role !== "admin") {
      throw errors.forbidden("Only administrators can reopen rejected or withdrawn applications");
    }
    if (input.newStage === "hired" && !["offer", "offer_pending"].includes(application.currentStage)) {
      throw errors.validation("Mark a candidate as Hired only from Offer or Offer Pending");
    }
    if (job.status === "closed" || job.status === "archived") {
      throw errors.conflict("Cannot change stages on a closed or archived job");
    }

    const nextStatus: ApplicationStatus =
      input.newStage === "hired"
        ? "hired"
        : input.newStage === "rejected"
          ? "rejected"
          : input.newStage === "withdrawn"
            ? "withdrawn"
            : "active";

    const [updated] = await tx
      .update(applications)
      .set({
        currentStage: input.newStage,
        status: nextStatus,
        withdrawnAt: input.newStage === "withdrawn" ? new Date() : isReopen ? null : application.withdrawnAt,
        updatedAt: new Date(),
      })
      .where(eq(applications.id, application.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update application stage");

    await tx.insert(applicationStageHistory).values({
      organizationId: staff.organizationId,
      applicationId: application.id,
      previousStage: application.currentStage,
      newStage: input.newStage,
      reason: input.reason ?? null,
      changedBy: staff.userId,
      changeSource: source,
    });
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      actorType: source === "recruiter" ? "user" : "agent",
      action: AUDIT.stageChanged,
      entityType: "application",
      entityId: application.id,
      oldValues: { stage: application.currentStage, status: application.status },
      newValues: {
        stage: updated.currentStage,
        status: updated.status,
        reason: input.reason ?? null,
        changeSource: source,
        approvalId: opts.approvalId,
      },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.applicationStageChanged,
      entityType: "application",
      entityId: application.id,
    });
    return updated;
  });
}

export async function withdrawApplicationForCandidate(
  session: SessionUser,
  applicationId: string,
): Promise<Application> {
  const owned = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    const [row] = await tx
      .select({ id: applications.id, organizationId: applications.organizationId, currentStage: applications.currentStage, status: applications.status })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .limit(1);
    return row ?? null;
  });
  if (!owned) throw errors.notFound("Application");
  if (owned.status === "withdrawn") {
    return withOrgTx(owned.organizationId, async (tx) => {
      const [app] = await tx.select().from(applications).where(eq(applications.id, owned.id)).limit(1);
      if (!app) throw errors.notFound("Application");
      return app;
    });
  }
  if (owned.status === "hired" || owned.status === "rejected") {
    throw errors.conflict("This application can no longer be withdrawn");
  }

  return withOrgTx(
    owned.organizationId,
    async (tx) => {
      const [updated] = await tx
        .update(applications)
        .set({ currentStage: "withdrawn", status: "withdrawn", withdrawnAt: new Date(), updatedAt: new Date() })
        .where(eq(applications.id, owned.id))
        .returning();
      if (!updated) throw errors.internal("Failed to withdraw application");
      await tx.insert(applicationStageHistory).values({
        organizationId: owned.organizationId,
        applicationId: owned.id,
        previousStage: owned.currentStage,
        newStage: "withdrawn",
        reason: "Withdrawn by candidate",
        changedBy: null,
        changeSource: "candidate",
      });
      await recordAudit(tx, {
        organizationId: owned.organizationId,
        actorType: "candidate",
        action: AUDIT.applicationWithdrawn,
        entityType: "application",
        entityId: owned.id,
        oldValues: { stage: owned.currentStage, status: owned.status },
        newValues: { stage: "withdrawn", status: "withdrawn" },
      });
      return updated;
    },
    { authUserId: session.authUserId },
  );
}

export async function getApplicationHistory(staff: StaffContext, applicationId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    await getScopedApplication(tx, staff, applicationId);
    return tx
      .select()
      .from(applicationStageHistory)
      .where(
        and(
          eq(applicationStageHistory.organizationId, staff.organizationId),
          eq(applicationStageHistory.applicationId, applicationId),
        ),
      )
      .orderBy(desc(applicationStageHistory.createdAt));
  });
}

export async function generateMatchForApplication(staff: StaffContext, applicationId: string) {
  assertCan(staff.role, "review_matches");
  await withOrgTx(staff.organizationId, async (tx) => {
    await getScopedApplication(tx, staff, applicationId);
  });
  return runMatchingAgent({
    organizationId: staff.organizationId,
    applicationId,
    userId: staff.userId,
  });
}

export async function getStaffByAuthEmail(tx: Tx, organizationId: string, email: string) {
  const [row] = await tx
    .select()
    .from(users)
    .where(and(eq(users.organizationId, organizationId), eq(users.email, email)))
    .limit(1);
  return row ?? null;
}


export const applicationUpdateSchema = z
  .object({
    resumeDocumentId: z.string().uuid().nullable().optional(),
    source: z.string().trim().max(100).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export async function updateApplication(
  staff: StaffContext,
  applicationId: string,
  input: z.infer<typeof applicationUpdateSchema>,
): Promise<Application> {
  assertCan(staff.role, "manage_applications");
  return withOrgTx(staff.organizationId, async (tx) => {
    const { application } = await getScopedApplication(tx, staff, applicationId);
    if (input.resumeDocumentId) {
      const [doc] = await tx
        .select({ id: resumeDocuments.id })
        .from(resumeDocuments)
        .where(
          and(
            eq(resumeDocuments.organizationId, staff.organizationId),
            eq(resumeDocuments.id, input.resumeDocumentId),
            eq(resumeDocuments.candidateId, application.candidateId),
          ),
        )
        .limit(1);
      if (!doc) throw errors.notFound("Resume document");
    }
    const [updated] = await tx
      .update(applications)
      .set({
        ...(input.resumeDocumentId !== undefined ? { resumeDocumentId: input.resumeDocumentId } : {}),
        ...(input.source !== undefined ? { source: input.source } : {}),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, application.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update application");
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.jobUpdated,
      entityType: "application",
      entityId: application.id,
      oldValues: { resumeDocumentId: application.resumeDocumentId, source: application.source },
      newValues: { resumeDocumentId: updated.resumeDocumentId, source: updated.source },
    });
    return updated;
  });
}
