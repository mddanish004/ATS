import "server-only";

import { and, asc, desc, eq, gt, lt, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  candidates,
  interviewFeedback,
  interviewKits,
  interviewSummaries,
  interviews,
  jobs,
  users,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import { getCalendarProviderForOrg } from "@/lib/calendar/providers";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withOrgTx, type Tx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";
import { runInterviewQuestionsAgent } from "@/agents/interview-questions";
import { runFeedbackSummaryAgent } from "@/agents/feedback-summary";

const dateTimeString = z
  .string()
  .trim()
  .min(1)
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date/time");

export const interviewCreateSchema = z
  .object({
    applicationId: z.string().uuid(),
    interviewerId: z.string().uuid(),
    interviewType: z.enum(["screening", "technical", "behavioral", "hiring_manager", "panel", "final"]),
    scheduledStart: dateTimeString,
    scheduledEnd: dateTimeString,
    timezone: z.string().trim().min(1).max(100).default("UTC"),
    meetingUrl: z.preprocess((v) => (v === "" ? null : v), z.string().url().max(2000).nullable().optional()),
  })
  .superRefine((v, ctx) => {
    if (new Date(v.scheduledEnd) <= new Date(v.scheduledStart)) {
      ctx.addIssue({ code: "custom", path: ["scheduledEnd"], message: "End time must be after start time" });
    }
  });

export const interviewUpdateSchema = z
  .object({
    interviewerId: z.string().uuid().optional(),
    interviewType: z.enum(["screening", "technical", "behavioral", "hiring_manager", "panel", "final"]).optional(),
    scheduledStart: dateTimeString.optional(),
    scheduledEnd: dateTimeString.optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    meetingUrl: z.preprocess((v) => (v === "" ? null : v), z.string().url().max(2000).nullable().optional()),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const feedbackCreateSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  feedback: z.string().trim().min(1).max(5000),
  strengths: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  concerns: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
});

export const interviewListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(["scheduled", "completed", "cancelled", "rescheduled"]).optional(),
  applicationId: z.string().uuid().optional(),
  jobId: z.string().uuid().optional(),
  interviewerId: z.string().uuid().optional(),
  upcoming: z.enum(["true", "false"]).optional(),
});

export type InterviewListQuery = z.infer<typeof interviewListQuerySchema>;

async function getScopedInterview(tx: Tx, staff: StaffContext, interviewId: string) {
  const [row] = await tx
    .select({ interview: interviews, application: applications, job: jobs })
    .from(interviews)
    .innerJoin(applications, and(eq(applications.organizationId, interviews.organizationId), eq(applications.id, interviews.applicationId)))
    .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
    .where(and(eq(interviews.organizationId, staff.organizationId), eq(interviews.id, interviewId)))
    .limit(1);
  if (!row) throw errors.notFound("Interview");
  if (staff.role === "hiring_manager" && row.job.hiringManagerId !== staff.userId) {
    throw errors.forbidden("Hiring managers can only access interviews for their assigned jobs");
  }
  return row;
}

export async function listInterviews(staff: StaffContext, query: InterviewListQuery) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions: SQL[] = [eq(interviews.organizationId, staff.organizationId)];
    if (query.status) conditions.push(eq(interviews.status, query.status));
    if (query.applicationId) conditions.push(eq(interviews.applicationId, query.applicationId));
    if (query.jobId) conditions.push(eq(applications.jobId, query.jobId));
    if (query.interviewerId) conditions.push(eq(interviews.interviewerId, query.interviewerId));
    if (query.upcoming === "true") conditions.push(gt(interviews.scheduledStart, new Date()));
    if (staff.role === "hiring_manager") conditions.push(eq(jobs.hiringManagerId, staff.userId));
    const where = and(...conditions);
    const [countRow] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(interviews)
      .innerJoin(applications, and(eq(applications.organizationId, interviews.organizationId), eq(applications.id, interviews.applicationId)))
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .where(where);
    const rows = await tx
      .select({
        id: interviews.id,
        applicationId: interviews.applicationId,
        interviewerId: interviews.interviewerId,
        interviewType: interviews.interviewType,
        scheduledStart: interviews.scheduledStart,
        scheduledEnd: interviews.scheduledEnd,
        timezone: interviews.timezone,
        meetingUrl: interviews.meetingUrl,
        status: interviews.status,
        calendarEventId: interviews.calendarEventId,
        createdAt: interviews.createdAt,
        candidateId: applications.candidateId,
        candidateName: candidates.fullName,
        jobId: jobs.id,
        jobTitle: jobs.title,
        interviewerName: users.fullName,
        feedbackCount: sql<number>`(select count(*)::int from interview_feedback f where f.organization_id = ${interviews.organizationId} and f.interview_id = ${interviews.id})`,
        hasSummary: sql<boolean>`exists (select 1 from interview_summaries s where s.organization_id = ${interviews.organizationId} and s.interview_id = ${interviews.id})`,
      })
      .from(interviews)
      .innerJoin(applications, and(eq(applications.organizationId, interviews.organizationId), eq(applications.id, interviews.applicationId)))
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .innerJoin(candidates, and(eq(candidates.organizationId, applications.organizationId), eq(candidates.id, applications.candidateId)))
      .leftJoin(users, and(eq(users.organizationId, interviews.organizationId), eq(users.id, interviews.interviewerId)))
      .where(where)
      .orderBy(asc(interviews.scheduledStart))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const total = countRow?.n ?? 0;
    return { items: rows, page: query.page, pageSize: query.pageSize, total, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  });
}

export async function getInterviewDetails(staff: StaffContext, interviewId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const row = await getScopedInterview(tx, staff, interviewId);
    const [interviewer] = await tx
      .select({ id: users.id, fullName: users.fullName, email: users.email, role: users.role })
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.id, row.interview.interviewerId)))
      .limit(1);
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, staff.organizationId), eq(candidates.id, row.application.candidateId)))
      .limit(1);
    const feedback = await tx
      .select({
        id: interviewFeedback.id,
        rating: interviewFeedback.rating,
        feedback: interviewFeedback.feedback,
        strengths: interviewFeedback.strengths,
        concerns: interviewFeedback.concerns,
        submittedAt: interviewFeedback.submittedAt,
        interviewerId: interviewFeedback.interviewerId,
        interviewerName: users.fullName,
      })
      .from(interviewFeedback)
      .leftJoin(users, and(eq(users.organizationId, interviewFeedback.organizationId), eq(users.id, interviewFeedback.interviewerId)))
      .where(and(eq(interviewFeedback.organizationId, staff.organizationId), eq(interviewFeedback.interviewId, interviewId)))
      .orderBy(desc(interviewFeedback.submittedAt));
    const [kit] = await tx
      .select()
      .from(interviewKits)
      .where(and(eq(interviewKits.organizationId, staff.organizationId), eq(interviewKits.interviewId, interviewId)))
      .orderBy(desc(interviewKits.createdAt))
      .limit(1);
    const [summary] = await tx
      .select()
      .from(interviewSummaries)
      .where(and(eq(interviewSummaries.organizationId, staff.organizationId), eq(interviewSummaries.interviewId, interviewId)))
      .orderBy(desc(interviewSummaries.generatedAt))
      .limit(1);
    const interviewers = await tx
      .select({ id: users.id, fullName: users.fullName, email: users.email, role: users.role })
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.isActive, true)))
      .orderBy(asc(users.fullName));
    return {
      interview: row.interview,
      application: row.application,
      job: row.job,
      candidate: candidate ?? null,
      interviewer: interviewer ?? null,
      feedback,
      kit: kit ?? null,
      summary: summary ?? null,
      interviewers,
    };
  });
}

export async function createInterview(staff: StaffContext, input: z.infer<typeof interviewCreateSchema>) {
  assertCan(staff.role, "schedule_interviews");
  const start = new Date(input.scheduledStart);
  const end = new Date(input.scheduledEnd);
  if (end <= start) throw errors.validation("End time must be after start time");

  return withOrgTx(staff.organizationId, async (tx) => {
    const [appRow] = await tx
      .select({ application: applications, job: jobs })
      .from(applications)
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .where(and(eq(applications.organizationId, staff.organizationId), eq(applications.id, input.applicationId)))
      .limit(1);
    if (!appRow) throw errors.notFound("Application");
    if (staff.role === "hiring_manager" && appRow.job.hiringManagerId !== staff.userId) {
      throw errors.forbidden("Hiring managers can only schedule interviews for their assigned jobs");
    }
    if (appRow.application.status !== "active") {
      throw errors.conflict("Cannot schedule an interview for an inactive application");
    }
    const [interviewer] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.id, input.interviewerId), eq(users.isActive, true)))
      .limit(1);
    if (!interviewer) throw errors.validation("Interviewer must be an active member of this organization");

    const conflict = await tx
      .select({ id: interviews.id })
      .from(interviews)
      .where(
        and(
          eq(interviews.organizationId, staff.organizationId),
          eq(interviews.interviewerId, input.interviewerId),
          ne(interviews.status, "cancelled"),
          lt(interviews.scheduledStart, end),
          gt(interviews.scheduledEnd, start),
        ),
      )
      .limit(1);
    if (conflict.length > 0) throw errors.conflict("The interviewer already has an interview during this time");

    const duplicate = await tx
      .select({ id: interviews.id })
      .from(interviews)
      .where(
        and(
          eq(interviews.organizationId, staff.organizationId),
          eq(interviews.applicationId, input.applicationId),
          ne(interviews.status, "cancelled"),
          eq(interviews.scheduledStart, start),
        ),
      )
      .limit(1);
    if (duplicate.length > 0) throw errors.conflict("An interview for this application already exists at this time");

    const [interview] = await tx
      .insert(interviews)
      .values({
        organizationId: staff.organizationId,
        applicationId: input.applicationId,
        interviewerId: input.interviewerId,
        interviewType: input.interviewType,
        scheduledStart: start,
        scheduledEnd: end,
        timezone: input.timezone || "UTC",
        meetingUrl: input.meetingUrl ?? null,
        status: "scheduled",
        createdBy: staff.userId,
      })
      .returning();
    if (!interview) throw errors.internal("Failed to schedule interview");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.interviewScheduled,
      entityType: "interview",
      entityId: interview.id,
      newValues: {
        applicationId: interview.applicationId,
        interviewerId: interview.interviewerId,
        scheduledStart: start.toISOString(),
        interviewType: interview.interviewType,
      },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.interviewScheduled,
      entityType: "interview",
      entityId: interview.id,
    });
    return interview;
  });
}

export async function updateInterview(
  staff: StaffContext,
  interviewId: string,
  input: z.infer<typeof interviewUpdateSchema>,
) {
  assertCan(staff.role, "schedule_interviews");
  return withOrgTx(staff.organizationId, async (tx) => {
    const { interview, job } = await getScopedInterview(tx, staff, interviewId);
    if (interview.status === "cancelled") throw errors.conflict("Cancelled interviews cannot be updated");
    if (interview.status === "completed") throw errors.conflict("Completed interviews cannot be updated");
    const start = input.scheduledStart ? new Date(input.scheduledStart) : interview.scheduledStart;
    const end = input.scheduledEnd ? new Date(input.scheduledEnd) : interview.scheduledEnd;
    if (end <= start) throw errors.validation("End time must be after start time");
    const interviewerId = input.interviewerId ?? interview.interviewerId;
    if (input.interviewerId) {
      const [row] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.organizationId, staff.organizationId), eq(users.id, input.interviewerId), eq(users.isActive, true)))
        .limit(1);
      if (!row) throw errors.validation("Interviewer must be an active member of this organization");
    }
    if (staff.role === "hiring_manager" && job.hiringManagerId !== staff.userId) {
      throw errors.forbidden("Hiring managers can only update interviews for their assigned jobs");
    }
    const conflict = await tx
      .select({ id: interviews.id })
      .from(interviews)
      .where(
        and(
          eq(interviews.organizationId, staff.organizationId),
          eq(interviews.interviewerId, interviewerId),
          ne(interviews.id, interview.id),
          ne(interviews.status, "cancelled"),
          lt(interviews.scheduledStart, end),
          gt(interviews.scheduledEnd, start),
        ),
      )
      .limit(1);
    if (conflict.length > 0) throw errors.conflict("The interviewer already has another interview during this time");

    const [updated] = await tx
      .update(interviews)
      .set({
        ...(input.interviewerId !== undefined ? { interviewerId: input.interviewerId } : {}),
        ...(input.interviewType !== undefined ? { interviewType: input.interviewType } : {}),
        scheduledStart: start,
        scheduledEnd: end,
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.meetingUrl !== undefined ? { meetingUrl: input.meetingUrl } : {}),
        updatedAt: new Date(),
      })
      .where(eq(interviews.id, interview.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update interview");
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.interviewScheduled,
      entityType: "interview",
      entityId: interview.id,
      oldValues: { scheduledStart: interview.scheduledStart.toISOString(), scheduledEnd: interview.scheduledEnd.toISOString() },
      newValues: { scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), rescheduled: true },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.interviewRescheduled,
      entityType: "interview",
      entityId: interview.id,
    });
    return updated;
  });
}

export async function cancelInterview(staff: StaffContext, interviewId: string) {
  assertCan(staff.role, "schedule_interviews");
  const result = await withOrgTx(staff.organizationId, async (tx) => {
    const { interview } = await getScopedInterview(tx, staff, interviewId);
    if (interview.status === "cancelled") return { interview, changed: false };
    const [updated] = await tx
      .update(interviews)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(eq(interviews.id, interview.id))
      .returning();
    if (!updated) throw errors.internal("Failed to cancel interview");
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.interviewCancelled,
      entityType: "interview",
      entityId: interview.id,
      oldValues: { status: interview.status },
      newValues: { status: "cancelled" },
    });
    return { interview: updated, changed: true };
  });

  if (result.changed && result.interview.calendarEventId) {
    try {
      const provider = await getCalendarProviderForOrg(staff.organizationId);
      await provider.cancelEvent(result.interview.calendarEventId);
    } catch (err) {
      console.warn("[interviews] calendar cancel failed", err instanceof Error ? err.message : "unknown");
    }
  }
  return result.interview;
}

export async function submitInterviewFeedback(
  staff: StaffContext,
  interviewId: string,
  input: z.infer<typeof feedbackCreateSchema>,
) {
  assertCan(staff.role, "submit_feedback");
  return withOrgTx(staff.organizationId, async (tx) => {
    const { interview } = await getScopedInterview(tx, staff, interviewId);
    if (interview.status === "cancelled") throw errors.conflict("Cannot submit feedback for a cancelled interview");
    const [feedback] = await tx
      .insert(interviewFeedback)
      .values({
        organizationId: staff.organizationId,
        interviewId: interview.id,
        interviewerId: staff.userId,
        rating: input.rating,
        feedback: input.feedback,
        strengths: input.strengths,
        concerns: input.concerns,
      })
      .returning();
    if (!feedback) throw errors.internal("Failed to submit feedback");
    await tx
      .update(interviews)
      .set({ status: "completed", updatedAt: new Date() })
      .where(eq(interviews.id, interview.id));
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.feedbackSubmitted,
      entityType: "interview_feedback",
      entityId: feedback.id,
      newValues: { interviewId: interview.id, rating: input.rating },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.interviewFeedbackSubmitted,
      entityType: "interview",
      entityId: interview.id,
    });
    return feedback;
  });
}

export async function generateInterviewQuestions(staff: StaffContext, interviewId: string) {
  assertCan(staff.role, "submit_feedback");
  await withOrgTx(staff.organizationId, async (tx) => {
    await getScopedInterview(tx, staff, interviewId);
  });
  return runInterviewQuestionsAgent({
    organizationId: staff.organizationId,
    interviewId,
    userId: staff.userId,
  });
}

export async function summarizeInterviewFeedback(staff: StaffContext, interviewId: string) {
  assertCan(staff.role, "submit_feedback");
  await withOrgTx(staff.organizationId, async (tx) => {
    await getScopedInterview(tx, staff, interviewId);
  });
  return runFeedbackSummaryAgent({
    organizationId: staff.organizationId,
    interviewId,
    userId: staff.userId,
  });
}

export const availabilityQuerySchema = z.object({
  interviewerId: z.string().uuid().optional(),
  startDate: dateTimeString,
  endDate: dateTimeString,
  timezone: z.string().trim().min(1).max(100).default("UTC"),
});

export async function getInterviewerAvailability(
  staff: StaffContext,
  input: z.infer<typeof availabilityQuerySchema>,
) {
  const start = new Date(input.startDate);
  const end = new Date(input.endDate);
  if (end <= start) throw errors.validation("End date must be after start date");
  if (end.getTime() - start.getTime() > 14 * 86_400_000) {
    throw errors.validation("Availability range cannot exceed 14 days");
  }
  const existing = await withOrgTx(staff.organizationId, async (tx) => {
    if (input.interviewerId) {
      const [u] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.organizationId, staff.organizationId), eq(users.id, input.interviewerId), eq(users.isActive, true)))
        .limit(1);
      if (!u) throw errors.notFound("Interviewer");
    }
    return tx
      .select({ scheduledStart: interviews.scheduledStart, scheduledEnd: interviews.scheduledEnd, interviewerId: interviews.interviewerId })
      .from(interviews)
      .where(
        and(
          eq(interviews.organizationId, staff.organizationId),
          ne(interviews.status, "cancelled"),
          lt(interviews.scheduledStart, end),
          gt(interviews.scheduledEnd, start),
          ...(input.interviewerId ? [eq(interviews.interviewerId, input.interviewerId)] : []),
        ),
      );
  });
  const provider = await getCalendarProviderForOrg(staff.organizationId);
  const slots = await provider.getAvailability({
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    timezone: input.timezone,
  });
  const available = slots.filter((slot) => {
    const s = new Date(slot.start);
    const e = new Date(slot.end);
    return !existing.some((b) => new Date(b.scheduledStart) < e && new Date(b.scheduledEnd) > s);
  });
  return { provider: provider.name, timezone: input.timezone, slots: available };
}
