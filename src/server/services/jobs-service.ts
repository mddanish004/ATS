import "server-only";

import { and, asc, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  jobs,
  organizations,
  users,
  type Job,
  type JobStatus,
  type Stage,
} from "@/db/schema";
import { randomToken, slugify } from "@/lib/crypto";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { withOrgTx, withPublicTx, type Tx } from "@/server/db";

const emptyToUndefined = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.any().optional(),
);

const optionalNumber = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
  z.number().finite().min(0).optional(),
);

const optionalDate = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.string().refine((v) => typeof v === "string" && !Number.isNaN(Date.parse(v)), "Invalid date").optional(),
);

const stringArray = z.array(z.string().trim().min(1).max(120)).max(50).default([]);

export const jobCreateSchema = z
  .object({
    title: z.string().trim().min(2).max(255),
    department: z.string().trim().max(150).optional(),
    description: z.string().trim().max(20000).default(""),
    responsibilities: stringArray,
    requiredSkills: stringArray,
    preferredSkills: stringArray,
    educationRequirements: stringArray,
    minExperience: optionalNumber,
    maxExperience: optionalNumber,
    location: z.string().trim().max(255).optional(),
    employmentType: z.enum(["full_time", "part_time", "contract", "internship", "temporary"]).default("full_time"),
    workplaceType: z.enum(["onsite", "hybrid", "remote"]).default("onsite"),
    salaryMin: optionalNumber,
    salaryMax: optionalNumber,
    openings: z.coerce.number().int().min(1).max(500).default(1),
    hiringManagerId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().uuid().optional()),
    deadline: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.minExperience !== undefined && v.maxExperience !== undefined && v.maxExperience < v.minExperience) {
      ctx.addIssue({ code: "custom", path: ["maxExperience"], message: "Maximum experience must be >= minimum" });
    }
    if (v.salaryMin !== undefined && v.salaryMax !== undefined && v.salaryMax < v.salaryMin) {
      ctx.addIssue({ code: "custom", path: ["salaryMax"], message: "Maximum salary must be >= minimum" });
    }
  });

export type JobCreateInput = z.infer<typeof jobCreateSchema>;

export const jobUpdateSchema = z
  .object({
    title: z.string().trim().min(2).max(255).optional(),
    department: z.string().trim().max(150).nullable().optional(),
    description: z.string().trim().max(20000).optional(),
    responsibilities: stringArray.optional(),
    requiredSkills: stringArray.optional(),
    preferredSkills: stringArray.optional(),
    educationRequirements: stringArray.optional(),
    minExperience: optionalNumber.nullable(),
    maxExperience: optionalNumber.nullable(),
    location: z.string().trim().max(255).nullable().optional(),
    employmentType: z.enum(["full_time", "part_time", "contract", "internship", "temporary"]).optional(),
    workplaceType: z.enum(["onsite", "hybrid", "remote"]).optional(),
    salaryMin: optionalNumber.nullable(),
    salaryMax: optionalNumber.nullable(),
    openings: z.coerce.number().int().min(1).max(500).optional(),
    hiringManagerId: z.preprocess(
      (v) => (v === "" || v === null ? null : v),
      z.string().uuid().nullable().optional(),
    ),
    deadline: z.preprocess(
      (v) => (v === "" || v === null ? null : v),
      z.string().refine((v) => typeof v === "string" && !Number.isNaN(Date.parse(v)), "Invalid date").nullable().optional(),
    ),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export type JobUpdateInput = z.infer<typeof jobUpdateSchema>;

export const jobListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["draft", "published", "paused", "closed", "archived", "all"]).default("all"),
  search: z.string().trim().max(120).optional(),
  department: z.string().trim().max(120).optional(),
  sort: z.enum(["created_at", "title", "published_at", "applications"]).default("created_at"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type JobListQuery = z.infer<typeof jobListQuerySchema>;

async function getScopedJob(tx: Tx, staff: StaffContext, jobId: string): Promise<Job> {
  const [job] = await tx
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.organizationId, staff.organizationId),
        eq(jobs.id, jobId),
        isNull(jobs.deletedAt),
      ),
    )
    .limit(1);
  if (!job) throw errors.notFound("Job");
  if (staff.role === "hiring_manager" && job.hiringManagerId !== staff.userId) {
    throw errors.forbidden("Hiring managers can only access jobs assigned to them");
  }
  return job;
}

async function generateUniqueJobSlug(tx: Tx, title: string): Promise<string> {
  const root = slugify(title) || "job";
  for (let i = 0; i < 5; i += 1) {
    const suffix = randomToken(3).replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 5);
    const slug = `${root.slice(0, 140)}-${suffix}`;
    const [existing] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(eq(jobs.slug, slug))
      .limit(1);
    if (!existing) return slug;
  }
  return `${root.slice(0, 120)}-${Date.now().toString(36)}`;
}

async function assertValidHiringManager(tx: Tx, organizationId: string, hiringManagerId: string): Promise<void> {
  const [manager] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.organizationId, organizationId),
        eq(users.id, hiringManagerId),
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  if (!manager) throw errors.validation("Hiring manager must be an active member of this organization");
}

export async function listJobs(staff: StaffContext, query: JobListQuery) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions: SQL[] = [
      eq(jobs.organizationId, staff.organizationId),
      isNull(jobs.deletedAt),
    ];
    if (query.status !== "all") conditions.push(eq(jobs.status, query.status as JobStatus));
    if (query.search) {
      const term = `%${query.search.replace(/[%_]/g, "\\$&")}%`;
      conditions.push(
        or(ilike(jobs.title, term), ilike(jobs.description, term), ilike(jobs.department, term))!,
      );
    }
    if (query.department) conditions.push(eq(jobs.department, query.department));
    if (staff.role === "hiring_manager") conditions.push(eq(jobs.hiringManagerId, staff.userId));

    const where = and(...conditions);
    const orderColumn =
      query.sort === "title"
        ? jobs.title
        : query.sort === "published_at"
          ? jobs.publishedAt
          : query.sort === "applications"
            ? sql`application_count`
            : jobs.createdAt;
    const direction = query.order === "asc" ? asc : desc;

    const [countRow] = await tx.select({ n: sql<number>`count(*)::int` }).from(jobs).where(where);
    const rows = await tx
      .select({
        id: jobs.id,
        title: jobs.title,
        slug: jobs.slug,
        department: jobs.department,
        location: jobs.location,
        employmentType: jobs.employmentType,
        workplaceType: jobs.workplaceType,
        status: jobs.status,
        openings: jobs.openings,
        requiredSkills: jobs.requiredSkills,
        minExperience: jobs.minExperience,
        maxExperience: jobs.maxExperience,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        deadline: jobs.deadline,
        publishedAt: jobs.publishedAt,
        createdAt: jobs.createdAt,
        updatedAt: jobs.updatedAt,
        hiringManagerId: jobs.hiringManagerId,
        hiringManagerName: users.fullName,
        applicationCount: sql<number>`(select count(*)::int from applications a where a.organization_id = ${jobs.organizationId} and a.job_id = ${jobs.id} and a.status in ('active','hired'))`,
        newApplicationCount: sql<number>`(select count(*)::int from applications a where a.organization_id = ${jobs.organizationId} and a.job_id = ${jobs.id} and a.current_stage = 'applied' and a.status = 'active')`,
      })
      .from(jobs)
      .leftJoin(
        users,
        and(eq(users.organizationId, jobs.organizationId), eq(users.id, jobs.hiringManagerId)),
      )
      .where(where)
      .orderBy(direction(orderColumn), desc(jobs.createdAt))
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

export async function getJobDetails(staff: StaffContext, jobId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const job = await getScopedJob(tx, staff, jobId);
    let hiringManagerName: string | null = null;
    if (job.hiringManagerId) {
      const [hm] = await tx
        .select({ fullName: users.fullName })
        .from(users)
        .where(
          and(eq(users.organizationId, staff.organizationId), eq(users.id, job.hiringManagerId)),
        )
        .limit(1);
      hiringManagerName = hm?.fullName ?? null;
    }
    const stageCounts = await tx
      .select({
        stage: applications.currentStage,
        count: sql<number>`count(*)::int`,
      })
      .from(applications)
      .where(
        and(
          eq(applications.organizationId, staff.organizationId),
          eq(applications.jobId, jobId),
          eq(applications.status, "active"),
        ),
      )
      .groupBy(applications.currentStage);
    return { job, hiringManagerName, stageCounts };
  });
}

export async function createJob(staff: StaffContext, input: JobCreateInput): Promise<Job> {
  assertCan(staff.role, "create_jobs");
  return withOrgTx(staff.organizationId, async (tx) => {
    if (input.hiringManagerId) {
      await assertValidHiringManager(tx, staff.organizationId, input.hiringManagerId);
    }
    const slug = await generateUniqueJobSlug(tx, input.title);
    const [job] = await tx
      .insert(jobs)
      .values({
        organizationId: staff.organizationId,
        title: input.title,
        slug,
        department: input.department || null,
        description: input.description,
        responsibilities: input.responsibilities,
        requiredSkills: input.requiredSkills,
        preferredSkills: input.preferredSkills,
        educationRequirements: input.educationRequirements,
        minExperience: input.minExperience !== undefined ? String(input.minExperience) : null,
        maxExperience: input.maxExperience !== undefined ? String(input.maxExperience) : null,
        location: input.location || null,
        employmentType: input.employmentType,
        workplaceType: input.workplaceType,
        salaryMin: input.salaryMin !== undefined ? String(input.salaryMin) : null,
        salaryMax: input.salaryMax !== undefined ? String(input.salaryMax) : null,
        openings: input.openings,
        status: "draft",
        hiringManagerId: input.hiringManagerId ?? null,
        deadline: input.deadline ? new Date(input.deadline) : null,
        createdBy: staff.userId,
        updatedBy: staff.userId,
      })
      .returning();
    if (!job) throw errors.internal("Failed to create job");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.jobCreated,
      entityType: "job",
      entityId: job.id,
      newValues: { title: job.title, status: job.status, requiredSkills: job.requiredSkills },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.jobCreated,
      entityType: "job",
      entityId: job.id,
    });
    return job;
  });
}

export async function updateJob(staff: StaffContext, jobId: string, input: JobUpdateInput): Promise<Job> {
  assertCan(staff.role, "create_jobs");
  return withOrgTx(staff.organizationId, async (tx) => {
    const job = await getScopedJob(tx, staff, jobId);
    if (input.hiringManagerId) {
      await assertValidHiringManager(tx, staff.organizationId, input.hiringManagerId);
    }
    const minExp = input.minExperience !== undefined ? input.minExperience : job.minExperience !== null ? Number(job.minExperience) : undefined;
    const maxExp = input.maxExperience !== undefined ? input.maxExperience : job.maxExperience !== null ? Number(job.maxExperience) : undefined;
    if (minExp !== undefined && maxExp !== undefined && maxExp !== null && minExp !== null && maxExp < minExp) {
      throw errors.validation("Maximum experience must be >= minimum");
    }
    const minSal = input.salaryMin !== undefined ? input.salaryMin : job.salaryMin !== null ? Number(job.salaryMin) : undefined;
    const maxSal = input.salaryMax !== undefined ? input.salaryMax : job.salaryMax !== null ? Number(job.salaryMax) : undefined;
    if (minSal !== undefined && maxSal !== undefined && maxSal !== null && minSal !== null && maxSal < minSal) {
      throw errors.validation("Maximum salary must be >= minimum");
    }

    const [updated] = await tx
      .update(jobs)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.department !== undefined ? { department: input.department } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.responsibilities !== undefined ? { responsibilities: input.responsibilities } : {}),
        ...(input.requiredSkills !== undefined ? { requiredSkills: input.requiredSkills } : {}),
        ...(input.preferredSkills !== undefined ? { preferredSkills: input.preferredSkills } : {}),
        ...(input.educationRequirements !== undefined ? { educationRequirements: input.educationRequirements } : {}),
        ...(input.minExperience !== undefined ? { minExperience: input.minExperience === null ? null : String(input.minExperience) } : {}),
        ...(input.maxExperience !== undefined ? { maxExperience: input.maxExperience === null ? null : String(input.maxExperience) } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
        ...(input.workplaceType !== undefined ? { workplaceType: input.workplaceType } : {}),
        ...(input.salaryMin !== undefined ? { salaryMin: input.salaryMin === null ? null : String(input.salaryMin) } : {}),
        ...(input.salaryMax !== undefined ? { salaryMax: input.salaryMax === null ? null : String(input.salaryMax) } : {}),
        ...(input.openings !== undefined ? { openings: input.openings } : {}),
        ...(input.hiringManagerId !== undefined ? { hiringManagerId: input.hiringManagerId } : {}),
        ...(input.deadline !== undefined ? { deadline: input.deadline === null ? null : new Date(input.deadline) } : {}),
        updatedBy: staff.userId,
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update job");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.jobUpdated,
      entityType: "job",
      entityId: job.id,
      oldValues: { title: job.title, status: job.status, requiredSkills: job.requiredSkills },
      newValues: { title: updated.title, status: updated.status, requiredSkills: updated.requiredSkills },
    });
    return updated;
  });
}

export async function publishJob(staff: StaffContext, jobId: string): Promise<Job> {
  assertCan(staff.role, "create_jobs");
  return withOrgTx(staff.organizationId, async (tx) => {
    const job = await getScopedJob(tx, staff, jobId);
    if (job.status === "published") return job;
    if (job.status !== "draft" && job.status !== "paused") {
      throw errors.conflict(`Cannot publish a job in status "${job.status}"`);
    }
    if (job.description.trim().length < 20) {
      throw errors.validation("Add a job description of at least 20 characters before publishing");
    }
    if (job.openings < 1) throw errors.validation("Openings must be at least 1");

    const now = new Date();
    const [updated] = await tx
      .update(jobs)
      .set({
        status: "published",
        publishedAt: job.publishedAt ?? now,
        updatedBy: staff.userId,
        updatedAt: now,
      })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw errors.internal("Failed to publish job");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.jobPublished,
      entityType: "job",
      entityId: job.id,
      oldValues: { status: job.status },
      newValues: { status: "published" },
    });
    await enqueueOutbox(tx, {
      organizationId: staff.organizationId,
      eventType: OUTBOX_EVENTS.jobPublished,
      entityType: "job",
      entityId: job.id,
    });
    return updated;
  });
}

export async function closeJob(staff: StaffContext, jobId: string): Promise<Job> {
  assertCan(staff.role, "create_jobs");
  return withOrgTx(staff.organizationId, async (tx) => {
    const job = await getScopedJob(tx, staff, jobId);
    if (job.status === "closed") return job;
    const [updated] = await tx
      .update(jobs)
      .set({ status: "closed", updatedBy: staff.userId, updatedAt: new Date() })
      .where(eq(jobs.id, job.id))
      .returning();
    if (!updated) throw errors.internal("Failed to close job");
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.jobClosed,
      entityType: "job",
      entityId: job.id,
      oldValues: { status: job.status },
      newValues: { status: "closed" },
    });
    return updated;
  });
}

export async function listJobApplications(
  staff: StaffContext,
  jobId: string,
  opts: { page: number; pageSize: number; stage?: string } = { page: 1, pageSize: 20 },
) {
  return withOrgTx(staff.organizationId, async (tx) => {
    await getScopedJob(tx, staff, jobId);
    const conditions: SQL[] = [
      eq(applications.organizationId, staff.organizationId),
      eq(applications.jobId, jobId),
    ];
    if (opts.stage) conditions.push(eq(applications.currentStage, opts.stage as Stage));
    const [countRow] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(applications)
      .where(and(...conditions));
    const rows = await tx
      .select({
        id: applications.id,
        candidateId: applications.candidateId,
        candidateName: sql<string>`(select full_name from candidates c where c.organization_id = ${applications.organizationId} and c.id = ${applications.candidateId})`,
        candidateEmail: sql<string>`(select email from candidates c where c.organization_id = ${applications.organizationId} and c.id = ${applications.candidateId})`,
        currentStage: applications.currentStage,
        status: applications.status,
        source: applications.source,
        appliedAt: applications.appliedAt,
        overallScore: sql<string | null>`(select m.overall_score from candidate_job_matches m where m.organization_id = ${applications.organizationId} and m.application_id = ${applications.id} limit 1)`,
      })
      .from(applications)
      .where(and(...conditions))
      .orderBy(desc(applications.appliedAt))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    const total = countRow?.n ?? 0;
    return {
      items: rows,
      page: opts.page,
      pageSize: opts.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / opts.pageSize)),
    };
  });
}

export async function listJobMatches(staff: StaffContext, jobId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    await getScopedJob(tx, staff, jobId);
    return tx.execute(sql`
      select m.id, m.application_id, m.candidate_id, m.overall_score, m.dimension_scores,
             m.matched_skills, m.missing_evidence, m.explanations, m.model_version, m.generated_at,
             c.full_name as candidate_name, c.headline as candidate_headline, a.current_stage
      from candidate_job_matches m
      join applications a on a.organization_id = m.organization_id and a.id = m.application_id
      join candidates c on c.organization_id = m.organization_id and c.id = m.candidate_id
      where m.organization_id = ${staff.organizationId} and m.job_id = ${jobId}
      order by m.overall_score desc
      limit 100
    `).then((r) => r.rows);
  });
}

export async function listPublishedJobs(filters: { search?: string; department?: string; location?: string } = {}) {
  return withPublicTx(async (tx) => {
    const conditions: SQL[] = [
      eq(jobs.status, "published"),
      isNull(jobs.deletedAt),
    ];
    if (filters.search) {
      const term = `%${filters.search.replace(/[%_]/g, "\\$&")}%`;
      conditions.push(or(ilike(jobs.title, term), ilike(jobs.description, term), ilike(jobs.department, term))!);
    }
    if (filters.department) conditions.push(eq(jobs.department, filters.department));
    if (filters.location) conditions.push(ilike(jobs.location, `%${filters.location.replace(/[%_]/g, "\\$&")}%`));

    return tx
      .select({
        id: jobs.id,
        slug: jobs.slug,
        title: jobs.title,
        department: jobs.department,
        location: jobs.location,
        workplaceType: jobs.workplaceType,
        employmentType: jobs.employmentType,
        requiredSkills: jobs.requiredSkills,
        preferredSkills: jobs.preferredSkills,
        minExperience: jobs.minExperience,
        maxExperience: jobs.maxExperience,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        publishedAt: jobs.publishedAt,
        deadline: jobs.deadline,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
      })
      .from(jobs)
      .innerJoin(organizations, eq(organizations.id, jobs.organizationId))
      .where(and(...conditions))
      .orderBy(desc(jobs.publishedAt))
      .limit(60);
  });
}

export async function getPublishedJobBySlug(slug: string) {
  return withPublicTx(async (tx) => {
    const [row] = await tx
      .select({
        job: jobs,
        organization: {
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          website: organizations.website,
          industry: organizations.industry,
        },
      })
      .from(jobs)
      .innerJoin(organizations, eq(organizations.id, jobs.organizationId))
      .where(and(eq(jobs.slug, slug), eq(jobs.status, "published"), isNull(jobs.deletedAt)))
      .limit(1);
    return row ?? null;
  });
}

export async function listPublicOrganizations() {
  return withPublicTx(async (tx) => {
    return tx
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
      .from(organizations)
      .innerJoin(jobs, eq(jobs.organizationId, organizations.id))
      .where(and(eq(jobs.status, "published"), isNull(jobs.deletedAt)))
      .groupBy(organizations.id, organizations.name, organizations.slug)
      .orderBy(asc(organizations.name));
  });
}

/** Job + organization context for JD intelligence (staff-scoped). */
export async function getJobForAgent(staff: StaffContext, jobId: string): Promise<Job> {
  return withOrgTx(staff.organizationId, async (tx) => getScopedJob(tx, staff, jobId));
}

export { emptyToUndefined };
