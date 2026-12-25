import "server-only";

import { redirect } from "next/navigation";
import { isAppError } from "@/lib/errors";
import { getSessionUser } from "@/server/auth/auth";
import {
  listMembershipsForSession,
  requireStaff,
  type StaffContext,
} from "@/server/auth/guards";
import type { Permission } from "@/server/auth/permissions";

/**
 * Page-level guard for dashboard Server Components. Redirects signed-out and
 * onboarding-incomplete users; permission failures fall through to error UI.
 */
export async function requireStaffPage(permission?: Permission): Promise<StaffContext> {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!session.emailVerified) redirect("/login?error=verify");

  const memberships = await listMembershipsForSession(session);
  if (memberships.length === 0) redirect("/onboarding");

  try {
    return await requireStaff(undefined, permission);
  } catch (err) {
    if (isAppError(err)) {
      if (err.code === "ORGANIZATION_REQUIRED") redirect("/select-org");
      if (err.code === "UNAUTHENTICATED") redirect("/login");
      if (err.code === "EMAIL_NOT_VERIFIED") redirect("/login?error=verify");
    }
    throw err;
  }
}
