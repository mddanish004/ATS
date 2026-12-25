import "server-only";

import { and, eq } from "drizzle-orm";
import {
  applications,
  candidates,
  communications,
  emailTemplates,
  idempotencyKeys,
  jobs,
  organizations,
} from "@/db/schema";
import { draftCandidateEmail } from "@/agents/communication";
import type { EmailPurpose } from "@/agents/communication/templates";
import { errors } from "@/lib/errors";
import { getEmailProviderForOrg } from "@/lib/email/providers";
import { isUniqueViolation, withOrgTx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

export type TemplateVars = Record<string, string>;

export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, key: string) => vars[key] ?? "");
}

function hasOptedOut(profileData: Record<string, unknown> | null): boolean {
  return Boolean(profileData && profileData.communicationOptOut === true);
}

/**
 * Creates a draft communication row (never sends). LLM/template generation runs
 * outside database transactions.
 */
export async function createApplicationEmailDraft(input: {
  organizationId: string;
  applicationId: string;
  purpose: EmailPurpose;
  customInstruction?: string | null;
  interviewId?: string | null;
}): Promise<{ communicationId: string; subject: string; body: string; to: string } | null> {
  const loaded = await withOrgTx(input.organizationId, async (tx) => {
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.organizationId, input.organizationId), eq(applications.id, input.applicationId)))
      .limit(1);
    if (!app) throw errors.notFound("Application");
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, input.organizationId), eq(jobs.id, app.jobId)))
      .limit(1);
    if (!job) throw errors.notFound("Job");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, input.organizationId), eq(candidates.id, app.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);
    const [template] = await tx
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.organizationId, input.organizationId),
          eq(emailTemplates.category, input.purpose),
          eq(emailTemplates.isActive, true),
        ),
      )
      .limit(1);
    return { app, job, candidate, orgName: org?.name ?? "Our company", template: template ?? null };
  });

  if (hasOptedOut(loaded.candidate.profileData)) return null;

  const vars: TemplateVars = {
    candidate_name: loaded.candidate.fullName,
    first_name: loaded.candidate.fullName.split(" ")[0] ?? loaded.candidate.fullName,
    job_title: loaded.job.title,
    company_name: loaded.orgName,
  };

  let subject: string;
  let body: string;
  if (loaded.template) {
    subject = renderTemplate(loaded.template.subject, vars);
    body = renderTemplate(loaded.template.body, vars);
  } else {
    const drafted = await draftCandidateEmail({
      organizationName: loaded.orgName,
      candidateName: loaded.candidate.fullName,
      jobTitle: loaded.job.title,
      purpose: input.purpose,
      customInstruction: input.customInstruction ?? undefined,
    });
    subject = drafted.draft.subject;
    body = drafted.draft.body;
  }

  return withOrgTx(input.organizationId, async (tx) => {
    const [row] = await tx
      .insert(communications)
      .values({
        organizationId: input.organizationId,
        candidateId: loaded.candidate.id,
        applicationId: loaded.app.id,
        channel: "email",
        direction: "outbound",
        subject,
        body,
        status: "draft",
      })
      .returning({ id: communications.id });
    if (!row) throw errors.internal("Failed to create communication draft");
    return { communicationId: row.id, subject, body, to: loaded.candidate.email };
  });
}

export async function createInterviewEmailDraft(input: {
  organizationId: string;
  interviewId: string;
  purpose: "interview_invitation" | "interview_reminder";
  customInstruction?: string | null;
}): Promise<{ communicationId: string; subject: string; body: string; to: string } | null> {
  const loaded = await withOrgTx(input.organizationId, async (tx) => {
    const { interviews, users } = await import("@/db/schema");
    const [interview] = await tx
      .select()
      .from(interviews)
      .where(and(eq(interviews.organizationId, input.organizationId), eq(interviews.id, input.interviewId)))
      .limit(1);
    if (!interview) throw errors.notFound("Interview");
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.organizationId, input.organizationId), eq(applications.id, interview.applicationId)))
      .limit(1);
    if (!app) throw errors.notFound("Application");
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, input.organizationId), eq(jobs.id, app.jobId)))
      .limit(1);
    if (!job) throw errors.notFound("Job");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, input.organizationId), eq(candidates.id, app.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);
    const [interviewer] = await tx
      .select({ fullName: users.fullName })
      .from(users)
      .where(and(eq(users.organizationId, input.organizationId), eq(users.id, interview.interviewerId)))
      .limit(1);
    return { interview, app, job, candidate, orgName: org?.name ?? "Our company", interviewerName: interviewer?.fullName };
  });

  if (hasOptedOut(loaded.candidate.profileData)) return null;

  const drafted = await draftCandidateEmail({
    organizationName: loaded.orgName,
    candidateName: loaded.candidate.fullName,
    jobTitle: loaded.job.title,
    purpose: input.purpose,
    interview: {
      startIso: loaded.interview.scheduledStart.toISOString(),
      timezone: loaded.interview.timezone,
      interviewType: loaded.interview.interviewType,
      meetingUrl: loaded.interview.meetingUrl,
      interviewerName: loaded.interviewerName,
    },
    customInstruction: input.customInstruction ?? undefined,
  });

  return withOrgTx(input.organizationId, async (tx) => {
    const [row] = await tx
      .insert(communications)
      .values({
        organizationId: input.organizationId,
        candidateId: loaded.candidate.id,
        applicationId: loaded.app.id,
        channel: "email",
        direction: "outbound",
        subject: drafted.draft.subject,
        body: drafted.draft.body,
        status: "draft",
      })
      .returning({ id: communications.id });
    if (!row) throw errors.internal("Failed to create interview email draft");
    return { communicationId: row.id, subject: drafted.draft.subject, body: drafted.draft.body, to: loaded.candidate.email };
  });
}

/**
 * Sends an approved draft communication. Returns existing result if already sent
 * (idempotent). Must be called only by approvals-service after approval checks.
 */
export async function sendCommunication(
  organizationId: string,
  communicationId: string,
  actorUserId: string | null,
) {
  const loaded = await withOrgTx(organizationId, async (tx) => {
    const [comm] = await tx
      .select()
      .from(communications)
      .where(and(eq(communications.organizationId, organizationId), eq(communications.id, communicationId)))
      .limit(1);
    if (!comm) throw errors.notFound("Communication");
    const [candidate] = await tx
      .select({ id: candidates.id, email: candidates.email, fullName: candidates.fullName })
      .from(candidates)
      .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, comm.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    return { comm, candidate };
  });

  if (loaded.comm.status === "sent") {
    return {
      communicationId: communicationId,
      provider: loaded.comm.provider,
      providerMessageId: loaded.comm.providerMessageId,
      idempotent: true,
    };
  }
  if (loaded.comm.status !== "draft" && loaded.comm.status !== "failed") {
    throw errors.conflict(`Communication is in status "${loaded.comm.status}" and cannot be sent`);
  }

  if (hasOptedOut((await withOrgTx(organizationId, async (tx) => {
    const [c] = await tx.select({ profileData: candidates.profileData }).from(candidates).where(eq(candidates.id, loaded.candidate.id)).limit(1);
    return c ?? null;
  }))?.profileData ?? null)) {
    throw errors.conflict("Candidate has opted out of recruiter communications");
  }

  const resolved = await getEmailProviderForOrg(organizationId);
  let sent;
  try {
    sent = await resolved.provider.send({
      to: loaded.candidate.email,
      subject: loaded.comm.subject ?? "(no subject)",
      body: loaded.comm.body ?? "",
      fromEmail: resolved.fromEmail,
      fromName: resolved.fromName,
    });
  } catch (err) {
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(communications)
        .set({ status: "failed", updatedAt: new Date() })
        .where(eq(communications.id, communicationId));
    });
    throw err;
  }

  const updated = await withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .update(communications)
      .set({
        status: "sent",
        provider: sent.provider,
        providerMessageId: sent.providerMessageId,
        sentAt: new Date(),
        createdBy: actorUserId,
        updatedAt: new Date(),
      })
      .where(eq(communications.id, communicationId))
      .returning();
    await recordAudit(tx, {
      organizationId,
      userId: actorUserId,
      actorType: actorUserId ? "user" : "system",
      action: AUDIT.communicationSent,
      entityType: "communication",
      entityId: communicationId,
      newValues: { provider: sent.provider, candidateId: loaded.candidate.id, applicationId: loaded.comm.applicationId },
    });
    return row;
  });

  return {
    communicationId,
    to: loaded.candidate.email,
    provider: sent.provider,
    providerMessageId: sent.providerMessageId,
    sentAt: updated?.sentAt?.toISOString() ?? new Date().toISOString(),
    idempotent: false,
  };
}

/**
 * Transactional application acknowledgement. Pre-approved by product policy
 * (PRD §4.3); still respects candidate communication opt-out and idempotency.
 */
export async function sendApplicationAcknowledgement(
  organizationId: string,
  applicationId: string,
): Promise<{ status: "sent" | "skipped" | "already_sent"; communicationId?: string }> {
  const idemKey = `application-ack:${applicationId}`;
  const prepared = await withOrgTx(organizationId, async (tx) => {
    const [existingKey] = await tx
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, idemKey))
      .limit(1);
    if (existingKey?.result && (existingKey.result as { communicationId?: string }).communicationId) {
      return { already: true as const, result: existingKey.result as { communicationId?: string } };
    }
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.organizationId, organizationId), eq(applications.id, applicationId)))
      .limit(1);
    if (!app) throw errors.notFound("Application");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, app.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    if (hasOptedOut(candidate.profileData)) return { already: false as const, skipped: true as const };

    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, app.jobId), eq(jobs.organizationId, organizationId)))
      .limit(1);
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const [comm] = await tx
      .insert(communications)
      .values({
        organizationId,
        candidateId: candidate.id,
        applicationId: app.id,
        channel: "email",
        direction: "outbound",
        subject: "",
        body: "",
        status: "sending",
      })
      .returning({ id: communications.id });
    if (!comm) throw errors.internal("Failed to prepare acknowledgement");

    try {
      await tx
        .insert(idempotencyKeys)
        .values({ organizationId, key: idemKey, actionType: "application_acknowledgement", result: { communicationId: comm.id, pending: true } });
    } catch (err) {
      if (isUniqueViolation(err)) return { already: true as const, result: { pending: true } as { communicationId?: string } };
      throw err;
    }

    const drafted = await draftCandidateEmail({
      organizationName: org?.name ?? "Our company",
      candidateName: candidate.fullName,
      jobTitle: job?.title ?? "the role",
      purpose: "application_acknowledgement",
    });
    return {
      already: false as const,
      candidateEmail: candidate.email,
      communicationId: comm.id,
      subject: drafted.draft.subject,
      body: drafted.draft.body,
      candidateId: candidate.id,
    };
  });

  if (prepared.already) {
    return { status: "already_sent", communicationId: prepared.result.communicationId };
  }
  if ("skipped" in prepared && prepared.skipped) {
    return { status: "skipped" };
  }
  if (!("candidateEmail" in prepared)) return { status: "skipped" };

  try {
    const resolved = await getEmailProviderForOrg(organizationId);
    const sent = await resolved.provider.send({
      to: prepared.candidateEmail,
      subject: prepared.subject,
      body: prepared.body,
      fromEmail: resolved.fromEmail,
      fromName: resolved.fromName,
    });
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(communications)
        .set({
          subject: prepared.subject,
          body: prepared.body,
          status: "sent",
          provider: sent.provider,
          providerMessageId: sent.providerMessageId,
          sentAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(communications.id, prepared.communicationId));
      await tx
        .update(idempotencyKeys)
        .set({
          result: {
            communicationId: prepared.communicationId,
            providerMessageId: sent.providerMessageId,
            provider: sent.provider,
          },
        })
        .where(eq(idempotencyKeys.key, idemKey));
      await recordAudit(tx, {
        organizationId,
        actorType: "system",
        action: AUDIT.communicationSent,
        entityType: "communication",
        entityId: prepared.communicationId,
        newValues: { applicationId, template: "application_acknowledgement", provider: sent.provider },
      });
    });
    return { status: "sent", communicationId: prepared.communicationId };
  } catch (err) {
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(communications)
        .set({ status: "failed", updatedAt: new Date() })
        .where(eq(communications.id, prepared.communicationId));
      await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.key, idemKey));
    });
    throw err;
  }
}

export async function listEmailTemplates(organizationId: string) {
  return withOrgTx(organizationId, async (tx) => {
    return tx.select().from(emailTemplates).where(eq(emailTemplates.organizationId, organizationId)).orderBy(emailTemplates.name);
  });
}
