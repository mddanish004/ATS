import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-form";
import { OrgChooser } from "@/components/onboarding";
import { getSessionUser } from "@/server/auth/auth";
import { listMembershipsForSession } from "@/server/auth/guards";

export const metadata = { title: "Select organization" };

export default async function SelectOrgPage() {
  const session = await getSessionUser();
  if (!session) redirect("/login?next=/select-org");
  if (!session.emailVerified) redirect("/login?error=verify");
  const memberships = await listMembershipsForSession(session);
  if (memberships.length === 0) redirect("/onboarding");

  return (
    <AuthShell
      title="Select an organization"
      description="Your account belongs to more than one organization. Choose the workspace context for this session."
    >
      <OrgChooser
        memberships={memberships.map((m) => ({
          organizationId: m.organizationId,
          organizationName: m.organizationName,
          role: m.role,
        }))}
      />
    </AuthShell>
  );
}
