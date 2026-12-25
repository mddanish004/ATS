import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-form";
import { AcceptInvite } from "@/components/onboarding";
import { getSessionUser } from "@/server/auth/auth";

export const metadata = { title: "Accept invitation" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getSessionUser();
  if (!session) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  if (!session.emailVerified) redirect("/login?error=verify");
  return (
    <AuthShell
      title="Join your team on Agentic ATS"
      description="Invitations are single-use, time-limited and only accepted by a verified account whose email matches the invited address."
    >
      <AcceptInvite token={token} email={session.email} />
    </AuthShell>
  );
}
