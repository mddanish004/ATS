import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm, AuthShell } from "@/components/auth-form";
import { getSessionUser } from "@/server/auth/auth";

export const metadata = { title: "Candidate sign in" };

export default async function CandidateLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const rawNext = params.next;
  const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/candidate/dashboard";
  const session = await getSessionUser();
  if (session?.emailVerified) redirect(next);

  return (
    <AuthShell
      title="Candidate sign in"
      description="Track your applications, upload updated resumes and manage your candidate profile. Internal recruiter notes and AI assessments are never visible here."
    >
      <AuthForm
        mode="signin"
        redirectTo={next}
        footer={
          <>
            New candidate?{" "}
            <Link href="/candidate/register" className="font-medium text-foreground underline">
              Create a candidate account
            </Link>
            <span className="mx-2">·</span>
            <Link href="/careers" className="font-medium text-foreground underline">
              Browse careers
            </Link>
          </>
        }
      />
    </AuthShell>
  );
}
