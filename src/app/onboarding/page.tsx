import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-form";
import { CreateOrgForm, OrgChooser } from "@/components/onboarding";
import { getSessionUser } from "@/server/auth/auth";
import { listMembershipsForSession } from "@/server/auth/guards";

export const metadata = { title: "Onboarding" };

export default async function OnboardingPage() {
  const session = await getSessionUser();
  if (!session) redirect("/login?next=/onboarding");
  if (!session.emailVerified) redirect("/login?error=verify");
  const memberships = await listMembershipsForSession(session);

  return (
    <AuthShell
      title={memberships.length > 0 ? "Set up or join a workspace" : "Create your organization"}
      description="Organizations isolate recruitment data completely. You can create a new organization and become its HR Administrator, or enter a workspace you already belong to."
    >
      <div className="space-y-6">
        {memberships.length > 0 ? (
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Your organizations</h2>
            <OrgChooser
              memberships={memberships.map((m) => ({
                organizationId: m.organizationId,
                organizationName: m.organizationName,
                role: m.role,
              }))}
            />
            <p className="text-xs text-muted-foreground">Need another organization? Create a new one below.</p>
          </div>
        ) : null}
        <div className={memberships.length > 0 ? "border-t border-border pt-5" : ""}>
          {memberships.length > 0 ? <h2 className="mb-3 text-sm font-semibold">Create a new organization</h2> : null}
          <CreateOrgForm defaultName={session.name} />
        </div>
      </div>
    </AuthShell>
  );
}
