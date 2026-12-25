import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";
import { organizations, users } from "@/db/schema";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { withOrgTx } from "@/server/db";

/**
 * Trusted server-side automation context used by durable workflow steps for
 * read/analysis operations and internal notifications. It maps to the
 * organization's first active admin/recruiter membership so service-layer
 * permission checks remain enforced. External actions never use this helper;
 * they only execute through the approval gate.
 */
export async function getSystemStaffContext(organizationId: string): Promise<StaffContext> {
  return withOrgTx(organizationId, async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    if (!org) throw errors.notFound("Organization");
    const [membership] = await tx
      .select()
      .from(users)
      .where(
        and(
          eq(users.organizationId, organizationId),
          eq(users.isActive, true),
          inArray(users.role, ["admin", "recruiter"]),
        ),
      )
      .orderBy(asc(users.createdAt))
      .limit(1);
    if (!membership) throw errors.forbidden("No active admin/recruiter membership is available for automation");
    return {
      session: {
        authUserId: membership.authUserId,
        email: membership.email,
        name: membership.fullName,
        emailVerified: true,
      },
      authUserId: membership.authUserId,
      email: membership.email,
      userId: membership.id,
      organizationId: organizationId,
      organizationName: org.name,
      organizationSlug: org.slug,
      role: membership.role,
      organization: org,
      membershipId: membership.id,
    };
  });
}
