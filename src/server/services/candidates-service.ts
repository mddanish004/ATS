import "server-only";

import { and, asc, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  auditLogs,
  candidateEducation,
  candidateExperiences,
  candidateJobMatches,
  candidateSkills,
  candidates,
  communications,
  interviewFeedback,
  interviews,
  jobs,
  resumeDocuments,
  type CandidateSkill,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import { getStorageProvider } from "@/lib/storage";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withContextTx, withOrgTx, type Tx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

const skillInput = z.object({
  name: z.string().trim().min(1).max(120),
  normalized: z.string().trim().max(120).optional(),
  evidence: z.string().trim().max(500).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const skillList = z
  .array(z.union([z.string().trim().min(1).max(120), skillInput]))
  .max(100)
  .transform((items): CandidateSkill[] =>
    items.map((item) =>
      typeof item === "string" ? { name: item } : { name: item.name, normalized: item.normalized, evidence: item.evidence, confidence: item.confidence },
    ),
  );

export const candidateListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  skill: z.string().trim().max(80).optional(),
  location: z.string().trim().max(120).optional(),
  minExperience: z.coerce.number().min(0).max(60).optional(),
  maxExperience: z.coerce.number().min(0).max(60).optional(),
  sort: z.enum(["created_at", "name", "experience"]).default("created_at"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type CandidateListQuery = z.infer<typeof candidateListQuerySchema>;

export const candidateCreateSchema = z.object({
  fullName: z.string().trim().min(1).max(255),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().max(50).optional(),
  location: z.string().trim().max(255).optional(),
  headline: z.string().trim().max(255).optional(),
  summary: z.string().trim().max(4000).optional(),
  totalExperienceYears: z.number().min(0).max(60).optional(),
  skills: skillList.default([]),
});

export const candidateUpdateSchema = z
  .object({
    fullName: z.string().trim().min(1).max(255).optional(),
    phone: z.string().trim().max(50).nullable().optional(),
    location: z.string().trim().max(255).nullable().optional(),
    headline: z.string().trim().max(255).nullable().optional(),
    summary: z.string().trim().max(4000).nullable().optional(),
    totalExperienceYears: z.number().min(0).max(60).nullable().optional(),
    skills: skillList.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export type CandidateUpdateInput = z.infer<typeof candidateUpdateSchema>;

export const candidateSelfUpdateSchema = z
  .object({
    fullName: z.string().trim().min(1).max(255).optional(),
    phone: z.string().trim().max(50).nullable().optional(),
    location: z.string().trim().max(255).nullable().optional(),
    headline: z.string().trim().max(255).nullable().optional(),
    summary: z.string().trim().max(4000).nullable().optional(),
    skills: skillList.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

async function assertCandidateVisible(tx: Tx, staff: StaffContext, candidateId: string) {
  const [candidate] = await tx
    .select()
    .from(candidates)
    .where(and(eq(candidates.organizationId, staff.organizationId), eq(candidates.id, candidateId)))
    .limit(1);
  if (!candidate) throw errors.notFound("Candidate");

  if (staff.role === "hiring_manager") {
    const visible = await tx
      .select({ id: applications.id })
      .from(applications)
      .innerJoin(
        jobs,
        and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)),
      )
      .where(
        and(
          eq(applications.organizationId, staff.organizationId),
          eq(applications.candidateId, candidateId),
          eq(jobs.hiringManagerId, staff.userId),
        ),
      )
      .limit(1);
    if (visible.length === 0) {
      throw errors.forbidden("Hiring managers can only view candidates assigned to their jobs");
    }
  }
  return candidate;
}

export async function listCandidates(staff: StaffContext, query: CandidateListQuery) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const conditions: SQL[] = [eq(candidates.organizationId, staff.organizationId)];
    if (query.search) {
      const term = `%${query.search.replace(/[%_]/g, "\\$&")}%`;
      conditions.push(
        or(
          ilike(candidates.fullName, term),
          ilike(candidates.email, term),
          ilike(candidates.headline, term),
          ilike(candidates.location, term),
        )!,
      );
    }
    if (query.skill) {
      conditions.push(sql`${candidates.skills}::text ilike ${`%${query.skill.replace(/[%_]/g, "\\$&")}%`}`);
    }
    if (query.location) {
      conditions.push(ilike(candidates.location, `%${query.location.replace(/[%_]/g, "\\$&")}%`));
    }
    if (query.minExperience !== undefined) {
      conditions.push(gte(candidates.totalExperienceYears, String(query.minExperience)));
    }
    if (query.maxExperience !== undefined) {
      conditions.push(lte(candidates.totalExperienceYears, String(query.maxExperience)));
    }
    if (staff.role === "hiring_manager") {
      conditions.push(sql`exists (
        select 1 from applications a
        join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
        where a.organization_id = ${staff.organizationId}
          and a.candidate_id = ${candidates.id}
          and j.hiring_manager_id = ${staff.userId}
      )`);
    }
    const where = and(...conditions);
    const [countRow] = await tx.select({ n: sql<number>`count(*)::int` }).from(candidates).where(where);

    const orderCol =
      query.sort === "name"
        ? candidates.fullName
        : query.sort === "experience"
          ? candidates.totalExperienceYears
          : candidates.createdAt;
    const rows = await tx
      .select({
        id: candidates.id,
        fullName: candidates.fullName,
        email: candidates.email,
        phone: candidates.phone,
        location: candidates.location,
        headline: candidates.headline,
        summary: candidates.summary,
        totalExperienceYears: candidates.totalExperienceYears,
        skills: candidates.skills,
        consentStatus: candidates.consentStatus,
        createdAt: candidates.createdAt,
        applicationCount: sql<number>`(select count(*)::int from applications a where a.organization_id = ${candidates.organizationId} and a.candidate_id = ${candidates.id})`,
        topMatchScore: sql<string | null>`(select max(m.overall_score)::text from candidate_job_matches m where m.organization_id = ${candidates.organizationId} and m.candidate_id = ${candidates.id})`,
      })
      .from(candidates)
      .where(where)
      .orderBy(
        query.order === "asc" ? asc(orderCol) : desc(orderCol),
        desc(candidates.createdAt),
      )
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

export async function getCandidateDetails(staff: StaffContext, candidateId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const candidate = await assertCandidateVisible(tx, staff, candidateId);

    const experiences = await tx
      .select()
      .from(candidateExperiences)
      .where(and(eq(candidateExperiences.organizationId, staff.organizationId), eq(candidateExperiences.candidateId, candidateId)))
      .orderBy(desc(candidateExperiences.startDate));
    const education = await tx
      .select()
      .from(candidateEducation)
      .where(and(eq(candidateEducation.organizationId, staff.organizationId), eq(candidateEducation.candidateId, candidateId)))
      .orderBy(desc(candidateEducation.endDate));
    const skills = await tx
      .select()
      .from(candidateSkills)
      .where(and(eq(candidateSkills.organizationId, staff.organizationId), eq(candidateSkills.candidateId, candidateId)))
      .orderBy(asc(candidateSkills.skillName));

    const appRows = await tx
      .select({
        id: applications.id,
        jobId: applications.jobId,
        jobTitle: jobs.title,
        currentStage: applications.currentStage,
        status: applications.status,
        source: applications.source,
        appliedAt: applications.appliedAt,
        resumeDocumentId: applications.resumeDocumentId,
        overallScore: candidateJobMatches.overallScore,
        matchId: candidateJobMatches.id,
        matchGeneratedAt: candidateJobMatches.generatedAt,
        hiringManagerId: jobs.hiringManagerId,
      })
      .from(applications)
      .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
      .leftJoin(
        candidateJobMatches,
        and(
          eq(candidateJobMatches.organizationId, applications.organizationId),
          eq(candidateJobMatches.applicationId, applications.id),
        ),
      )
      .where(
        and(eq(applications.organizationId, staff.organizationId), eq(applications.candidateId, candidateId)),
      )
      .orderBy(desc(applications.appliedAt));

    const scopedApps =
      staff.role === "hiring_manager"
        ? appRows.filter((a) => a.hiringManagerId === staff.userId)
        : appRows;
    const appIds = scopedApps.map((a) => a.id);

    const documents = await tx
      .select({
        id: resumeDocuments.id,
        originalFilename: resumeDocuments.originalFilename,
        mimeType: resumeDocuments.mimeType,
        fileSize: resumeDocuments.fileSize,
        parsingStatus: resumeDocuments.parsingStatus,
        parserVersion: resumeDocuments.parserVersion,
        errorMessage: resumeDocuments.errorMessage,
        createdAt: resumeDocuments.createdAt,
      })
      .from(resumeDocuments)
      .where(
        and(
          eq(resumeDocuments.organizationId, staff.organizationId),
          eq(resumeDocuments.candidateId, candidateId),
        ),
      )
      .orderBy(desc(resumeDocuments.createdAt));

    const matchRows = await tx
      .select()
      .from(candidateJobMatches)
      .where(
        and(
          eq(candidateJobMatches.organizationId, staff.organizationId),
          eq(candidateJobMatches.candidateId, candidateId),
        ),
      )
      .orderBy(desc(candidateJobMatches.generatedAt));

    const scopedMatches =
      staff.role === "hiring_manager"
        ? matchRows.filter((m) => scopedApps.some((a) => a.id === m.applicationId))
        : matchRows;

    const interviewRows =
      appIds.length > 0
        ? await tx
            .select({
              id: interviews.id,
              applicationId: interviews.applicationId,
              interviewType: interviews.interviewType,
              scheduledStart: interviews.scheduledStart,
              scheduledEnd: interviews.scheduledEnd,
              status: interviews.status,
              interviewerName: sql<string>`(select full_name from users u where u.organization_id = ${interviews.organizationId} and u.id = ${interviews.interviewerId})`,
              feedbackCount: sql<number>`(select count(*)::int from interview_feedback f where f.organization_id = ${interviews.organizationId} and f.interview_id = ${interviews.id})`,
            })
            .from(interviews)
            .where(eq(interviews.organizationId, staff.organizationId))
            .orderBy(desc(interviews.scheduledStart))
            .then((rows) => rows.filter((r) => appIds.includes(r.applicationId)))
        : [];

    const comms = await tx
      .select()
      .from(communications)
      .where(
        and(
          eq(communications.organizationId, staff.organizationId),
          eq(communications.candidateId, candidateId),
        ),
      )
      .orderBy(desc(communications.createdAt))
      .limit(50);

    const stageHistory =
      appIds.length > 0
        ? await tx
            .select({
              id: sql<string>`h.id::text`,
              applicationId: sql<string>`h.application_id::text`,
              previousStage: sql<string | null>`h.previous_stage`,
              newStage: sql<string>`h.new_stage`,
              reason: sql<string | null>`h.reason`,
              changeSource: sql<string>`h.change_source`,
              createdAt: sql<string>`h.created_at::text`,
            })
            .from(sql`application_stage_history h`)
            .where(sql`h.organization_id = ${staff.organizationId}`)
            .orderBy(sql`h.created_at desc`)
            .limit(100)
            .then((rows) => rows.filter((r) => appIds.includes(r.applicationId)))
        : [];

    return {
      candidate,
      experiences,
      education,
      skills,
      applications: scopedApps,
      documents,
      matches: scopedMatches,
      interviews: interviewRows,
      communications: comms,
      stageHistory,
    };
  });
}

export async function getCandidateTimeline(staff: StaffContext, candidateId: string) {
  const details = await getCandidateDetails(staff, candidateId);
  const events: Array<{
    id: string;
    type: string;
    title: string;
    description: string;
    timestamp: string;
    applicationId?: string;
  }> = [];

  for (const app of details.applications) {
    events.push({
      id: `applied-${app.id}`,
      type: "application_submitted",
      title: `Applied to ${app.jobTitle}`,
      description: `Stage: ${app.currentStage.replace(/_/g, " ")}`,
      timestamp: new Date(app.appliedAt).toISOString(),
      applicationId: app.id,
    });
    if (app.matchGeneratedAt) {
      events.push({
        id: `match-${app.id}`,
        type: "match_generated",
        title: `AI match generated for ${app.jobTitle}`,
        description: `Overall score ${app.overallScore ? Number(app.overallScore).toFixed(1) : "n/a"}/100`,
        timestamp: new Date(app.matchGeneratedAt).toISOString(),
        applicationId: app.id,
      });
    }
  }
  for (const doc of details.documents) {
    events.push({
      id: `resume-${doc.id}`,
      type: "resume_uploaded",
      title: `Resume uploaded: ${doc.originalFilename}`,
      description: `Parsing status: ${doc.parsingStatus.replace(/_/g, " ")}`,
      timestamp: new Date(doc.createdAt).toISOString(),
    });
  }
  for (const h of details.stageHistory) {
    events.push({
      id: `stage-${h.id}`,
      type: "stage_changed",
      title: `Stage moved to ${h.newStage.replace(/_/g, " ")}`,
      description: `${h.previousStage ? `from ${h.previousStage.replace(/_/g, " ")}` : "initial stage"}${h.reason ? ` · ${h.reason}` : ""} (${h.changeSource})`,
      timestamp: h.createdAt,
      applicationId: h.applicationId,
    });
  }
  for (const i of details.interviews) {
    events.push({
      id: `interview-${i.id}`,
      type: "interview_scheduled",
      title: `${i.interviewType.replace(/_/g, " ")} interview ${i.status}`,
      description: `With ${i.interviewerName ?? "interviewer"} · ${new Date(i.scheduledStart).toUTCString()}`,
      timestamp: new Date(i.scheduledStart).toISOString(),
      applicationId: i.applicationId,
    });
  }
  for (const c of details.communications) {
    events.push({
      id: `comm-${c.id}`,
      type: "communication",
      title: `${c.direction === "outbound" ? "Sent" : "Received"} ${c.channel}: ${c.subject ?? "(no subject)"}`,
      description: `Status: ${c.status}`,
      timestamp: new Date(c.createdAt).toISOString(),
      applicationId: c.applicationId ?? undefined,
    });
  }
  events.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  return events;
}

export async function createCandidate(staff: StaffContext, input: z.infer<typeof candidateCreateSchema>) {
  assertCan(staff.role, "view_candidates");
  return withOrgTx(staff.organizationId, async (tx) => {
    const [existing] = await tx
      .select({ id: candidates.id })
      .from(candidates)
      .where(
        and(
          eq(candidates.organizationId, staff.organizationId),
          eq(candidates.email, input.email.toLowerCase()),
        ),
      )
      .limit(1);
    if (existing) throw errors.conflict("A candidate with this email already exists in this organization");

    const [created] = await tx
      .insert(candidates)
      .values({
        organizationId: staff.organizationId,
        fullName: input.fullName,
        email: input.email.toLowerCase(),
        phone: input.phone || null,
        location: input.location || null,
        headline: input.headline || null,
        summary: input.summary || null,
        totalExperienceYears:
          input.totalExperienceYears !== undefined ? String(input.totalExperienceYears) : null,
        skills: input.skills,
        consentStatus: false,
        profileData: { addedBy: staff.userId },
      })
      .returning();
    if (!created) throw errors.internal("Failed to create candidate");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.candidateCreated,
      entityType: "candidate",
      entityId: created.id,
      newValues: { fullName: created.fullName, email: created.email },
    });
    return created;
  });
}

export async function updateCandidate(
  staff: StaffContext,
  candidateId: string,
  input: CandidateUpdateInput,
) {
  assertCan(staff.role, "view_candidates");
  return withOrgTx(staff.organizationId, async (tx) => {
    const candidate = await assertCandidateVisible(tx, staff, candidateId);
    if (staff.role === "hiring_manager") {
      // Hiring managers may only submit recommendations/feedback, not edit candidate records.
      throw errors.forbidden("Hiring managers cannot modify candidate records");
    }

    const [updated] = await tx
      .update(candidates)
      .set({
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.headline !== undefined ? { headline: input.headline } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.totalExperienceYears !== undefined
          ? { totalExperienceYears: input.totalExperienceYears === null ? null : String(input.totalExperienceYears) }
          : {}),
        ...(input.skills !== undefined ? { skills: input.skills } : {}),
        updatedAt: new Date(),
      })
      .where(eq(candidates.id, candidate.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update candidate");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.candidateUpdated,
      entityType: "candidate",
      entityId: candidate.id,
      oldValues: { fullName: candidate.fullName, location: candidate.location, skills: candidate.skills.length },
      newValues: { fullName: updated.fullName, location: updated.location, skills: updated.skills.length },
    });
    return updated;
  });
}

/** Candidate self-service profile edit with a restricted field set. */
export async function updateCandidateSelf(
  authUserId: string,
  candidateId: string,
  input: z.infer<typeof candidateSelfUpdateSchema>,
) {
  const [owned] = await withContextTx({ authUserId }, async (tx) => {
    return tx
      .select({ id: candidates.id, organizationId: candidates.organizationId })
      .from(candidates)
      .where(and(eq(candidates.id, candidateId), eq(candidates.authUserId, authUserId)))
      .limit(1);
  });
  if (!owned) throw errors.notFound("Candidate profile");

  return withOrgTx(owned.organizationId, async (tx) => {
    const [current] = await tx
      .select()
      .from(candidates)
      .where(eq(candidates.id, owned.id))
      .limit(1);
    if (!current) throw errors.notFound("Candidate profile");
    const [updated] = await tx
      .update(candidates)
      .set({
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.headline !== undefined ? { headline: input.headline } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.skills !== undefined ? { skills: input.skills } : {}),
        updatedAt: new Date(),
      })
      .where(eq(candidates.id, current.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update profile");
    await recordAudit(tx, {
      organizationId: owned.organizationId,
      actorType: "candidate",
      action: AUDIT.candidateUpdated,
      entityType: "candidate",
      entityId: current.id,
      newValues: { fields: Object.keys(input), selfService: true },
    });
    return updated;
  }, { authUserId });
}

export async function exportCandidateData(staff: StaffContext, candidateId: string) {
  assertCan(staff.role, "manage_org");
  const data = await getCandidateDetails(staff, candidateId);
  return {
    exportedAt: new Date().toISOString(),
    formatVersion: "1.0",
    candidate: {
      fullName: data.candidate.fullName,
      email: data.candidate.email,
      phone: data.candidate.phone,
      location: data.candidate.location,
      headline: data.candidate.headline,
      summary: data.candidate.summary,
      skills: data.candidate.skills,
      consentStatus: data.candidate.consentStatus,
      consentVersion: data.candidate.consentVersion,
      consentedAt: data.candidate.consentedAt,
    },
    experiences: data.experiences,
    education: data.education,
    applications: data.applications,
    documents: data.documents,
    communications: data.communications,
    interviews: data.interviews,
    matches: data.matches,
  };
}

/**
 * Deletes organization-scoped candidate data and stored document objects.
 * Neon Auth identity is not deleted automatically (may be shared with other
 * organizations/roles); document manual identity removal in the privacy runbook.
 */
export async function deleteCandidateData(staff: StaffContext, candidateId: string) {
  assertCan(staff.role, "manage_org");
  const keys = await withOrgTx(staff.organizationId, async (tx) => {
    const [candidate] = await tx
      .select({ id: candidates.id, email: candidates.email })
      .from(candidates)
      .where(and(eq(candidates.organizationId, staff.organizationId), eq(candidates.id, candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    const docs = await tx
      .select({ objectKey: resumeDocuments.objectKey })
      .from(resumeDocuments)
      .where(eq(resumeDocuments.candidateId, candidateId));
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: "candidate.deleted",
      entityType: "candidate",
      entityId: candidateId,
      oldValues: { email: candidate.email },
    });
    await tx.delete(candidates).where(eq(candidates.id, candidateId));
    return docs.map((d) => d.objectKey);
  });

  const storage = getStorageProvider();
  for (const key of keys) {
    try {
      await storage.remove(key);
    } catch (err) {
      console.warn("[candidates] failed to delete object", key, err instanceof Error ? err.message : "unknown");
    }
  }
  return { deleted: true, objectsRemoved: keys.length };
}

export async function getCandidateForAgent(staff: StaffContext, candidateId: string) {
  return withOrgTx(staff.organizationId, async (tx) => assertCandidateVisible(tx, staff, candidateId));
}

export { withContextTx, isNull };
