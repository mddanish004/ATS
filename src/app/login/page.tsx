import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm, AuthShell } from "@/components/auth-form";
import { Alert } from "@/components/ui";
import { getSessionUser } from "@/server/auth/auth";

export const metadata = { title: "Sign in" };

function safeNext(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/dashboard";
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const session = await getSessionUser();
  if (session?.emailVerified) redirect(next);
  const verifyError = (Array.isArray(params.error) ? params.error[0] : params.error) === "verify";

  return (
    <AuthShell
      title="Sign in to your workspace"
      description="Manage jobs, candidates, interviews and approvals. Authentication is handled by Neon Auth with first-party secure cookies."
      aside={
        <div className="rounded-lg border border-border bg-card p-4 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Seeded development accounts</p>
          <p className="mt-1">admin@acme.test · recruiter@acme.test · manager@acme.test</p>
          <p className="mt-1">Password is the <code className="font-mono">SEED_PASSWORD</code> from your local environment.</p>
        </div>
      }
    >
      {verifyError ? (
        <Alert variant="warning" className="mb-4">
          Verify your email address before continuing. Check your inbox for the Neon Auth verification message.
        </Alert>
      ) : null}
      <AuthForm
        mode="signin"
        redirectTo={next}
        footer={
          <>
            New organization?{" "}
            <Link href="/register" className="font-medium text-foreground underline">
              Create an account
            </Link>
            <span className="mx-2">·</span>
            <Link href="/candidate/login" className="font-medium text-foreground underline">
              Candidate sign in
            </Link>
          </>
        }
      />
    </AuthShell>
  );
}
