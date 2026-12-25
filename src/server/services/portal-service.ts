import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";
import {
  applications,
  candidates,
  interviews,
  jobs,
  organizations,
  resumeDocuments,
  type Candidate,
  type Interview,
  type ResumeDocument,
} from "@/db/schema";
import type { SessionUser } from "@/server/auth/auth";
import { withContextTx, withOrgTx } from "@/server/db";

export type CandidateProfileWithOrg = Candidate & {
  organizationName: string;
  organizationSlug: string;
};

export async function getCandidateProfilesForSession(
  session: SessionUser,
): Promise<CandidateProfileWithOrg[]> {
  return withContextTx({ authUserId: session.authUserId }, async (tx) => {
    const rows = await tx
      .select({
        candidate: candidates,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
      })
      .from(candidates)
      .innerJoin(organizations, eq(organizations.id, candidates.organizationId))
      .where(eq(candidates.authUserId, session.authUserId));
    return rows.map((r) => ({
      ...r.candidate,
      organizationName: r.organizationName,
      organizationSlug: r.organizationSlug,
    }));
  });
}

export async function getCandidateProfileForOrg(
  session: SessionUser,
  organizationId: string,
): Promise<Candidate | null> {
  return withContextTx({ authUserId: session.authUserId }, async (tx) => {
    const [row] = await tx
      .select()
      .from(candidates)
      .where(
        and(
          eq(candidates.authUserId, session.authUserId),
          eq(candidates.organizationId, organizationId),
        ),
      )
      .limit(1);
    return row ?? null;
  });
}

export type PortalApplication = {
  id: string;
  jobId: string;
  jobTitle: string;
  jobSlug: string;
  jobLocation: string | null;
  organizationName: string;
  currentStage: string;
  status: string;
  appliedAt: Date;
  withdrawnAt: Date | null;
  organizationId: string;
};

export type PortalResume = Pick<
  ResumeDocument,
  "id" | "originalFilename" | "parsingStatus" | "createdAt" | "mimeType" | "fileSize" | "errorMessage"
>;

export async function getCandidatePortalOverview(session: SessionUser): Promise<{
  profiles: CandidateProfileWithOrg[];
  applications: PortalApplication[];
  resumes: PortalResume[];
  upcomingInterviews: Array<Pick<Interview, "id" | "interviewType" | "scheduledStart" | "scheduledEnd" | "status" | "timezone"> & { jobTitle: string }>;
}> {
  const profiles = await getCandidateProfilesForSession(session);
  const applicationsOut: PortalApplication[] = [];
  const upcomingInterviews: Array<Pick<Interview, "id" | "interviewType" | "scheduledStart" | "scheduledEnd" | "status" | "timezone"> & { jobTitle: string }> = [];

  for (const profile of profiles) {
    const orgId = profile.organizationId;
    const apps = await withOrgTx(
      orgId,
      async (tx) => {
        const rows = await tx
          .select({
            id: applications.id,
            jobId: jobs.id,
            jobTitle: jobs.title,
            jobSlug: jobs.slug,
            jobLocation: jobs.location,
            currentStage: applications.currentStage,
            status: applications.status,
            appliedAt: applications.appliedAt,
            withdrawnAt: applications.withdrawnAt,
          })
          .from(applications)
          .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
          .where(
            and(
              eq(applications.organizationId, orgId),
              eq(applications.candidateId, profile.id),
            ),
          )
          .orderBy(desc(applications.appliedAt));
        return rows;
      },
      { authUserId: session.authUserId },
    );
    for (const app of apps) {
      applicationsOut.push({
        ...app,
        organizationName: profile.organizationName,
        organizationId: orgId,
      });
    }

    const appIds = apps.map((a) => a.id);
    if (appIds.length > 0) {
      const ints = await withOrgTx(
        orgId,
        async (tx) => {
          const rows = await tx
            .select({
              id: interviews.id,
              interviewType: interviews.interviewType,
              scheduledStart: interviews.scheduledStart,
              scheduledEnd: interviews.scheduledEnd,
              status: interviews.status,
              timezone: interviews.timezone,
              applicationId: interviews.applicationId,
            })
            .from(interviews)
            .where(eq(interviews.organizationId, orgId))
            .orderBy(interviews.scheduledStart);
          return rows.filter((r) => appIds.includes(r.applicationId) && r.status !== "cancelled");
        },
        { authUserId: session.authUserId },
      );
      for (const item of ints) {
        const app = apps.find((a) => a.id === item.applicationId);
        upcomingInterviews.push({
          id: item.id,
          interviewType: item.interviewType,
          scheduledStart: item.scheduledStart,
          scheduledEnd: item.scheduledEnd,
          status: item.status,
          timezone: item.timezone,
          jobTitle: app?.jobTitle ?? "Interview",
        });
      }
    }
  }

  applicationsOut.sort((a, b) => new Date(b.appliedAt).getTime() - new Date(a.appliedAt).getTime());
  upcomingInterviews.sort((a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime());

  const resumes = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({
        id: resumeDocuments.id,
        originalFilename: resumeDocuments.originalFilename,
        parsingStatus: resumeDocuments.parsingStatus,
        createdAt: resumeDocuments.createdAt,
        mimeType: resumeDocuments.mimeType,
        fileSize: resumeDocuments.fileSize,
        errorMessage: resumeDocuments.errorMessage,
      })
      .from(resumeDocuments)
      .orderBy(desc(resumeDocuments.createdAt));
  });

  return { profiles, applications: applicationsOut, resumes, upcomingInterviews };
}

export async function getCandidateResumeForSession(
  session: SessionUser,
  candidateId: string,
): Promise<PortalResume[]> {
  const profiles = await getCandidateProfilesForSession(session);
  const profile = profiles.find((p) => p.id === candidateId);
  if (!profile) return [];
  return withOrgTx(
    profile.organizationId,
    async (tx) => {
      return tx
        .select({
          id: resumeDocuments.id,
          originalFilename: resumeDocuments.originalFilename,
          parsingStatus: resumeDocuments.parsingStatus,
          createdAt: resumeDocuments.createdAt,
          mimeType: resumeDocuments.mimeType,
          fileSize: resumeDocuments.fileSize,
          errorMessage: resumeDocuments.errorMessage,
        })
        .from(resumeDocuments)
        .where(
          and(
            eq(resumeDocuments.organizationId, profile.organizationId),
            eq(resumeDocuments.candidateId, candidateId),
          ),
        )
        .orderBy(desc(resumeDocuments.createdAt));
    },
    { authUserId: session.authUserId },
  );
}

export async function getApplicationsForCandidateIdsOrg(
  session: SessionUser,
  organizationId: string,
  candidateId: string,
) {
  return withOrgTx(
    organizationId,
    async (tx) => {
      return tx
        .select({
          id: applications.id,
          jobTitle: jobs.title,
          currentStage: applications.currentStage,
          status: applications.status,
          appliedAt: applications.appliedAt,
        })
        .from(applications)
        .innerJoin(jobs, and(eq(jobs.organizationId, applications.organizationId), eq(jobs.id, applications.jobId)))
        .where(and(eq(applications.organizationId, organizationId), eq(applications.candidateId, candidateId)))
        .orderBy(desc(applications.appliedAt));
    },
    { authUserId: session.authUserId },
  );
}

export async function getCandidatesForIds(session: SessionUser) {
  const profiles = await getCandidateProfilesForSession(session);
  return profiles.map((p) => p.id);
}

export { inArray };
