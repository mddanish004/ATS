import "server-only";

import crypto from "node:crypto";

import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  candidates,
  invitations,
  organizations,
  users,
  type Organization,
  type StaffRole,
  type User,
} from "@/db/schema";
import { hashToken, randomToken, slugify } from "@/lib/crypto";
import { errors } from "@/lib/errors";
import type { SessionUser } from "@/server/auth/auth";
import type { StaffContext } from "@/server/auth/guards";
import {
  setTxOrgId,
  withContextTx,
  withOrgTx,
  type Tx,
} from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(255),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase letters, numbers and hyphens")
    .optional(),
  website: z.string().trim().url().max(500).optional().or(z.literal("")),
  industry: z.string().trim().max(100).optional(),
  companySize: z.string().trim().max(50).optional(),
  timezone: z.string().trim().max(100).default("UTC"),
  fullName: z.string().trim().min(1).max(255).optional(),
});

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

async function uniqueOrgSlug(tx: Tx, base: string): Promise<string> {
  const root = slugify(base) || "org";
  const existing = await tx
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(sql`${organizations.slug} = ${root} or ${organizations.slug} like ${`${root}-%`}`);
  const taken = new Set(existing.map((e) => e.slug));
  if (!taken.has(root)) return root;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${root}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

/**
 * Creates an organization and makes the verified creator its HR administrator.
 * Does not use Neon Auth's organization plugin.
 */
export async function createOrganization(
  session: SessionUser,
  input: CreateOrganizationInput,
): Promise<{ organization: Organization; membership: User }> {
  if (!session.emailVerified) throw errors.emailNotVerified();

  // publicRead lets the slug lookup and INSERT ... RETURNING see organizations under RLS;
  // tenant context is then set to the freshly generated organization id for the membership insert.
  return withContextTx({ authUserId: session.authUserId, publicRead: true }, async (tx) => {
    let slug = input.slug;
    if (slug) {
      const [taken] = await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.slug, slug))
        .limit(1);
      if (taken) throw errors.conflict("That organization slug is already in use");
    } else {
      slug = await uniqueOrgSlug(tx, input.name);
    }

    const newOrgId = crypto.randomUUID();
    await setTxOrgId(tx, newOrgId);
    const [organization] = await tx
      .insert(organizations)
      .values({
        id: newOrgId,
        name: input.name,
        slug,
        website: input.website || null,
        industry: input.industry || null,
        companySize: input.companySize || null,
        timezone: input.timezone || "UTC",
      })
      .returning();
    if (!organization) throw errors.internal("Failed to create organization");

    const [membership] = await tx
      .insert(users)
      .values({
        organizationId: organization.id,
        authUserId: session.authUserId,
        email: session.email,
        fullName: input.fullName || session.name || session.email.split("@")[0] || "Admin",
        role: "admin",
        isActive: true,
      })
      .returning();
    if (!membership) throw errors.internal("Failed to create admin membership");

    await recordAudit(tx, {
      organizationId: organization.id,
      userId: membership.id,
      action: AUDIT.orgCreated,
      entityType: "organization",
      entityId: organization.id,
      newValues: { name: organization.name, slug: organization.slug },
    });

    return { organization, membership };
  });
}

export const inviteStaffSchema = z.object({
  email: z.string().trim().email().max(255),
  role: z.enum(["admin", "recruiter", "hiring_manager"]),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export async function createInvitation(
  staff: StaffContext,
  input: z.infer<typeof inviteStaffSchema>,
  baseUrl: string,
): Promise<{ invitationId: string; token: string; acceptUrl: string; expiresAt: Date; email: string; role: StaffRole }> {
  const email = input.email.toLowerCase();
  return withOrgTx(staff.organizationId, async (tx) => {
    const [existingMember] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.email, email)))
      .limit(1);
    if (existingMember) throw errors.conflict("That email already belongs to a staff member");

    const token = randomToken(32);
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000);

    const [invite] = await tx
      .insert(invitations)
      .values({
        organizationId: staff.organizationId,
        email,
        role: input.role,
        tokenHash,
        invitedBy: staff.userId,
        expiresAt,
      })
      .returning({ id: invitations.id });
    if (!invite) throw errors.internal("Failed to create invitation");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: AUDIT.invitationCreated,
      entityType: "invitation",
      entityId: invite.id,
      newValues: { email, role: input.role },
    });

    return {
      invitationId: invite.id,
      token,
      acceptUrl: `${baseUrl.replace(/\/$/, "")}/invite/${token}`,
      expiresAt,
      email,
      role: input.role,
    };
  });
}

export async function listInvitations(staff: StaffContext) {
  return withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        expiresAt: invitations.expiresAt,
        acceptedAt: invitations.acceptedAt,
        revokedAt: invitations.revokedAt,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .where(eq(invitations.organizationId, staff.organizationId))
      .orderBy(desc(invitations.createdAt))
      .limit(100);
  });
}

/**
 * Accepts an invitation. Requires a verified session whose email exactly matches
 * the invited email. Tokens are single-use, expiring, and stored hashed.
 */
export async function acceptInvitation(session: SessionUser, token: string): Promise<{ membership: User; organization: Organization }> {
  if (!session.emailVerified) throw errors.emailNotVerified();
  const tokenHash = hashToken(token.trim());
  if (!tokenHash) throw errors.validation("Invitation token is required");

  return withContextTx({ authUserId: session.authUserId, inviteTokenHash: tokenHash }, async (tx) => {
    const [invite] = await tx
      .select()
      .from(invitations)
      .where(eq(invitations.tokenHash, tokenHash))
      .limit(1);
    if (!invite) throw errors.notFound("Invitation");
    if (invite.acceptedAt) throw errors.conflict("This invitation was already accepted");
    if (invite.revokedAt) throw errors.conflict("This invitation was revoked");
    if (invite.expiresAt.getTime() < Date.now()) throw errors.conflict("This invitation has expired");
    if (invite.email.toLowerCase() !== session.email.toLowerCase()) {
      throw errors.forbidden("Sign in with the email address that was invited");
    }

    await setTxOrgId(tx, invite.organizationId);

    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.organizationId, invite.organizationId),
          eq(users.authUserId, session.authUserId),
        ),
      )
      .limit(1);
    if (existing) throw errors.conflict("You are already a member of this organization");

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, invite.organizationId))
      .limit(1);
    if (!org) throw errors.notFound("Organization");

    const [membership] = await tx
      .insert(users)
      .values({
        organizationId: invite.organizationId,
        authUserId: session.authUserId,
        email: session.email,
        fullName: session.name || session.email.split("@")[0] || "Team member",
        role: invite.role,
        isActive: true,
      })
      .returning();
    if (!membership) throw errors.internal("Failed to create membership");

    await tx
      .update(invitations)
      .set({ acceptedAt: new Date() })
      .where(eq(invitations.id, invite.id));

    await recordAudit(tx, {
      organizationId: invite.organizationId,
      userId: membership.id,
      action: AUDIT.invitationAccepted,
      entityType: "invitation",
      entityId: invite.id,
      newValues: { email: session.email, role: invite.role },
    });

    return { membership, organization: org };
  });
}

export async function getAuthMe(session: SessionUser) {
  if (!session.emailVerified) throw errors.emailNotVerified();
  const memberships = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({
        membershipId: users.id,
        organizationId: organizations.id,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
        role: users.role,
        isActive: users.isActive,
        timezone: organizations.timezone,
      })
      .from(users)
      .innerJoin(organizations, eq(organizations.id, users.organizationId))
      .where(and(eq(users.authUserId, session.authUserId), eq(users.isActive, true)));
  });

  const candidateProfiles = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({
        id: candidates.id,
        organizationId: candidates.organizationId,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
        fullName: candidates.fullName,
        email: candidates.email,
        consentStatus: candidates.consentStatus,
      })
      .from(candidates)
      .innerJoin(organizations, eq(organizations.id, candidates.organizationId))
      .where(eq(candidates.authUserId, session.authUserId));
  });

  return {
    user: {
      authUserId: session.authUserId,
      email: session.email,
      name: session.name,
      emailVerified: session.emailVerified,
    },
    memberships,
    candidateProfiles,
  };
}

export const createCandidateProfileSchema = z.object({
  organizationId: z.string().uuid().optional(),
  organizationSlug: z.string().trim().min(1).max(100).optional(),
  jobId: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(255),
  phone: z.string().trim().max(50).optional(),
  location: z.string().trim().max(255).optional(),
  headline: z.string().trim().max(255).optional(),
  summary: z.string().trim().max(4000).optional(),
  consent: z.literal(true, { error: "Consent to the privacy policy is required" }),
  consentVersion: z.string().trim().min(1).max(50).default("v1"),
});

/**
 * Creates (or updates) the candidate record for the authenticated user inside
 * the target organization. Email always comes from the verified auth session.
 */
export async function createCandidateProfile(
  session: SessionUser,
  input: z.infer<typeof createCandidateProfileSchema>,
) {
  if (!session.emailVerified) throw errors.emailNotVerified();

  let orgId = input.organizationId ?? null;
  if (!orgId && input.jobId) {
    const jobRow = await withContextTx({ publicRead: true }, async (tx) => {
      const res = await tx.execute(
        sql`select organization_id from jobs where id = ${input.jobId} and status = 'published' and deleted_at is null limit 1`,
      );
      return res.rows[0] as { organization_id?: string } | undefined;
    });
    orgId = jobRow?.organization_id ?? null;
  }
  if (!orgId && input.organizationSlug) {
    const orgRow = await withContextTx({ publicRead: true }, async (tx) => {
      const res = await tx.execute(
        sql`select id from organizations where slug = ${input.organizationSlug} limit 1`,
      );
      return res.rows[0] as { id?: string } | undefined;
    });
    orgId = orgRow?.id ?? null;
  }
  if (!orgId) throw errors.validation("organizationId, organizationSlug or a published jobId is required");

  return withContextTx({ authUserId: session.authUserId, orgId }, async (tx) => {
    const [org] = await tx
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId as string))
      .limit(1);
    if (!org) throw errors.notFound("Organization");

    if (input.jobId) {
      const res = await tx.execute(
        sql`select id from jobs where id = ${input.jobId} and organization_id = ${org.id} and status = 'published' and deleted_at is null limit 1`,
      );
      if (!res.rows[0]) throw errors.notFound("Published job");
    }

    const [existing] = await tx
      .select()
      .from(candidates)
      .where(
        and(
          eq(candidates.organizationId, org.id),
          eq(candidates.authUserId, session.authUserId),
        ),
      )
      .limit(1);

    if (existing) {
      if (!existing.consentStatus) {
        const [updated] = await tx
          .update(candidates)
          .set({
            consentStatus: true,
            consentVersion: input.consentVersion,
            consentedAt: new Date(),
            updatedAt: new Date(),
            phone: input.phone ?? existing.phone,
            location: input.location ?? existing.location,
            headline: input.headline ?? existing.headline,
            summary: input.summary ?? existing.summary,
            fullName: input.fullName || existing.fullName,
          })
          .where(eq(candidates.id, existing.id))
          .returning();
        return updated ?? existing;
      }
      return existing;
    }

    const [created] = await tx
      .insert(candidates)
      .values({
        organizationId: org.id,
        authUserId: session.authUserId,
        fullName: input.fullName,
        email: session.email,
        phone: input.phone || null,
        location: input.location || null,
        headline: input.headline || null,
        summary: input.summary || null,
        consentStatus: true,
        consentVersion: input.consentVersion,
        consentedAt: new Date(),
      })
      .returning();
    if (!created) throw errors.internal("Failed to create candidate profile");

    await recordAudit(tx, {
      organizationId: org.id,
      actorType: "candidate",
      userId: null,
      action: AUDIT.candidateCreated,
      entityType: "candidate",
      entityId: created.id,
      newValues: { email: created.email, fullName: created.fullName, consentVersion: created.consentVersion },
    });
    return created;
  });
}

export async function listStaff(staff: StaffContext) {
  return withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        role: users.role,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.organizationId, staff.organizationId))
      .orderBy(asc(users.createdAt));
  });
}

export const updateUserSchema = z
  .object({
    role: z.enum(["admin", "recruiter", "hiring_manager"]).optional(),
    isActive: z.boolean().optional(),
    fullName: z.string().trim().min(1).max(255).optional(),
  })
  .refine((v) => v.role !== undefined || v.isActive !== undefined || v.fullName !== undefined, {
    message: "Nothing to update",
  });

export async function updateStaffUser(
  staff: StaffContext,
  targetUserId: string,
  input: z.infer<typeof updateUserSchema>,
) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [target] = await tx
      .select()
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.id, targetUserId)))
      .limit(1);
    if (!target) throw errors.notFound("User");

    // Never allow removing the last active admin.
    const losingAdmin =
      target.role === "admin" &&
      ((input.role !== undefined && input.role !== "admin") || input.isActive === false);
    if (losingAdmin) {
      const [adminCount] = await tx
        .select({ n: count() })
        .from(users)
        .where(
          and(
            eq(users.organizationId, staff.organizationId),
            eq(users.role, "admin"),
            eq(users.isActive, true),
            ne(users.id, target.id),
          ),
        );
      if (!adminCount || adminCount.n === 0) {
        throw errors.conflict("The organization must keep at least one active administrator");
      }
    }

    const [updated] = await tx
      .update(users)
      .set({
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, target.id))
      .returning();
    if (!updated) throw errors.internal("Failed to update user");

    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: input.isActive === false ? AUDIT.userDeactivated : AUDIT.userRoleChanged,
      entityType: "user",
      entityId: target.id,
      oldValues: { role: target.role, isActive: target.isActive, fullName: target.fullName },
      newValues: { role: updated.role, isActive: updated.isActive, fullName: updated.fullName },
    });

    return updated;
  });
}



export async function listAssignableStaff(staff: StaffContext) {
  return withOrgTx(staff.organizationId, async (tx) => {
    return tx
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
      })
      .from(users)
      .where(and(eq(users.organizationId, staff.organizationId), eq(users.isActive, true)))
      .orderBy(asc(users.fullName));
  });
}

const weightsSchema = z.object({
  required_skills: z.number().min(0).max(1),
  experience: z.number().min(0).max(1),
  role_relevance: z.number().min(0).max(1),
  preferred_skills: z.number().min(0).max(1),
  certifications: z.number().min(0).max(1),
});

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(255).optional(),
  website: z.preprocess((v) => (v === "" ? null : v), z.string().trim().url().max(500).nullable().optional()),
  industry: z.string().trim().max(100).nullable().optional(),
  companySize: z.string().trim().max(50).nullable().optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  matchingWeights: weightsSchema
    .refine((w) => Math.abs(w.required_skills + w.experience + w.role_relevance + w.preferred_skills + w.certifications - 1) < 0.001, {
      message: "Matching weights must total 1.0 (100%)",
    })
    .optional(),
  retentionDays: z.number().int().min(30).max(3650).optional(),
  followUp: z
    .object({
      invitationHours: z.number().int().min(1).max(720),
      recruiterFollowUpHours: z.number().int().min(1).max(720),
    })
    .optional(),
});

export async function updateOrganization(
  staff: StaffContext,
  input: z.infer<typeof updateOrganizationSchema>,
): Promise<Organization> {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [current] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, staff.organizationId))
      .limit(1);
    if (!current) throw errors.notFound("Organization");
    const settings = { ...(current.settings ?? {}) };
    if (input.matchingWeights) settings.matchingWeights = input.matchingWeights;
    if (input.retentionDays !== undefined) settings.retentionDays = input.retentionDays;
    if (input.followUp) settings.followUp = input.followUp;

    const [updated] = await tx
      .update(organizations)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.website !== undefined ? { website: input.website } : {}),
        ...(input.industry !== undefined ? { industry: input.industry } : {}),
        ...(input.companySize !== undefined ? { companySize: input.companySize } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        settings,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, staff.organizationId))
      .returning();
    if (!updated) throw errors.internal("Failed to update organization");
    await recordAudit(tx, {
      organizationId: staff.organizationId,
      userId: staff.userId,
      action: "organization.updated",
      entityType: "organization",
      entityId: staff.organizationId,
      oldValues: { name: current.name, settings: current.settings },
      newValues: { name: updated.name, settings: updated.settings },
    });
    return updated;
  });
}
