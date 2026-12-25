import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { errors, isAppError } from "@/lib/errors";
import { getSessionUser } from "@/server/auth/auth";
import { listMembershipsForSession, requireStaff } from "@/server/auth/guards";
import { countUnreadNotifications } from "@/server/services/notification-service";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!session.emailVerified) redirect("/login?error=verify");

  try {
    const staff = await requireStaff();
    const memberships = await listMembershipsForSession(session);
    const unreadCount = await countUnreadNotifications(staff).catch(() => 0);
    return (
      <AppShell
        fullName={staff.session.name || staff.email.split("@")[0] || "User"}
        email={staff.email}
        role={staff.role}
        organizationName={staff.organizationName}
        organizationId={staff.organizationId}
        memberships={memberships.map((m) => ({
          organizationId: m.organizationId,
          organizationName: m.organizationName,
          role: m.role,
        }))}
        unreadCount={unreadCount}
      >
        {children}
      </AppShell>
    );
  } catch (err) {
    if (isAppError(err)) {
      if (err.code === "ORGANIZATION_REQUIRED") redirect("/select-org");
      if (err.code === "FORBIDDEN") redirect("/onboarding");
      if (err.code === "EMAIL_NOT_VERIFIED") redirect("/login?error=verify");
      if (err.code === "UNAUTHENTICATED") redirect("/login");
      if (err.code === "RESOURCE_NOT_FOUND") throw errors.notFound("Workspace");
    }
    throw err;
  }
}
