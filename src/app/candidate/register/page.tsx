import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-form";
import { CandidateRegisterForm } from "@/components/candidate-register-form";
import { Alert } from "@/components/ui";
import { getSessionUser } from "@/server/auth/auth";
import { getCandidateProfilesForSession } from "@/server/services/portal-service";
import { listPublicOrganizations } from "@/server/services/jobs-service";

export const metadata = { title: "Candidate registration" };

export default async function CandidateRegisterPage() {
  const session = await getSessionUser();
  if (session) {
    const profiles = await getCandidateProfilesForSession(session).catch(() => []);
    if (profiles.length > 0) redirect("/candidate/dashboard");
  }
  const organizations = await listPublicOrganizations();
  return (
    <AuthShell
      title="Create your candidate profile"
      description="Register to apply for open roles, upload your resume and track application status. Your data belongs to the organization you choose."
      aside={
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>Already registered?</p>
          <p>
            <Link href="/candidate/login" className="font-medium text-foreground underline">
              Candidate sign in
            </Link>{" "}
            ·{" "}
            <Link href="/careers" className="font-medium text-foreground underline">
              Browse open roles
            </Link>
          </p>
        </div>
      }
    >
      {organizations.length === 0 ? (
        <Alert variant="warning" className="mb-4">
          No organization has published jobs yet, so candidate profile creation is unavailable.
        </Alert>
      ) : null}
      <CandidateRegisterForm
        organizations={organizations}
        signedIn={Boolean(session)}
        email={session?.email}
      />
    </AuthShell>
  );
}
