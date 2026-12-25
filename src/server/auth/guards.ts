import "server-only";

import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import {
  candidates,
  organizations,
  users,
  type Candidate,
  type Organization,
  type StaffRole,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import { getAuth, getSessionUser, type SessionUser } from "@/server/auth/auth";
import { assertCan, type Permission } from "@/server/auth/permissions";
import { withContextTx, withOrgTx } from "@/server/db";

export type StaffContext = {
  session: SessionUser;
  authUserId: string;
  email: string;
  userId: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: StaffRole;
  organization: Organization;
  membershipId: string;
};

export type StaffMembership = {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: StaffRole;
};

const ACTIVE_ORG_COOKIE = "active_org";

export async function getSelectedOrganizationId(request?: Request): Promise<string | null> {
  const headerValue = request?.headers.get("x-organization-id")?.trim();
  if (headerValue) return headerValue;
  const store = await cookies();
  return store.get(ACTIVE_ORG_COOKIE)?.value?.trim() || null;
}

export async function listMembershipsForSession(session: SessionUser): Promise<StaffMembership[]> {
  // users_self_read RLS policy permits selecting own membership rows with app.auth_user_id set.
  const rows = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({
        id: users.id,
        organizationId: users.organizationId,
        role: users.role,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
      })
      .from(users)
      .innerJoin(organizations, eq(organizations.id, users.organizationId))
      .where(and(eq(users.authUserId, session.authUserId), eq(users.isActive, true)));
  });
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organizationId,
    organizationName: r.organizationName,
    organizationSlug: r.organizationSlug,
    role: r.role,
  }));
}

/**
 * Resolves the authenticated staff context on every request.
 * - Requires a valid Neon Auth session with a verified email.
 * - Re-reads membership.is_active from Postgres on every call (no cached active state).
 * - Selects org via X-Organization-Id header (API) or active_org cookie (UI).
 */
export async function requireStaff(request?: Request, permission?: Permission): Promise<StaffContext> {
  const session = await getSessionUser();
  if (!session) throw errors.unauthenticated();
  if (!session.emailVerified) throw errors.emailNotVerified();

  const memberships = await listMembershipsForSession(session);
  if (memberships.length === 0) {
    throw errors.forbidden("No active organization membership found for this account");
  }

  const requestedOrgId = await getSelectedOrganizationId(request);
  let chosen: StaffMembership | undefined;
  if (requestedOrgId) {
    chosen = memberships.find((m) => m.organizationId === requestedOrgId);
    if (!chosen) throw errors.forbidden("You are not an active member of the requested organization");
  } else if (memberships.length === 1) {
    chosen = memberships[0];
  } else {
    throw errors.organizationRequired("Select an organization with X-Organization-Id or active_org cookie");
  }
  if (!chosen) throw errors.organizationRequired();

  const organization = await withOrgTx(chosen.organizationId, async (tx) => {
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, chosen.organizationId))
      .limit(1);
    return org;
  });
  if (!organization) throw errors.organizationRequired();

  const staff: StaffContext = {
    session,
    authUserId: session.authUserId,
    email: session.email,
    userId: chosen.id,
    organizationId: chosen.organizationId,
    organizationName: organization.name,
    organizationSlug: organization.slug,
    role: chosen.role,
    organization,
    membershipId: chosen.id,
  };

  if (permission) assertCan(staff.role, permission);
  return staff;
}

export type CandidateContext = {
  session: SessionUser;
  candidates: Candidate[];
};

/**
 * Candidate authorization is derived solely from application `candidates` rows,
 * never from the internal `users` table or Neon Auth metadata.
 */
export async function requireCandidate(): Promise<CandidateContext> {
  const session = await getSessionUser();
  if (!session) throw errors.unauthenticated();
  if (!session.emailVerified) throw errors.emailNotVerified();
  const rows = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx.select().from(candidates).where(eq(candidates.authUserId, session.authUserId));
  });
  if (rows.length === 0) {
    throw errors.forbidden("No candidate profile is linked to this account");
  }
  return { session, candidates: rows };
}

export async function getOptionalSessionUser(): Promise<SessionUser | null> {
  return getSessionUser();
}

export async function requireVerifiedSession(): Promise<SessionUser> {
  const session = await getSessionUser();
  if (!session) throw errors.unauthenticated();
  if (!session.emailVerified) throw errors.emailNotVerified();
  return session;
}

export { ACTIVE_ORG_COOKIE };
