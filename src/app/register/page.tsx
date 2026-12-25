import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm, AuthShell } from "@/components/auth-form";
import { getSessionUser } from "@/server/auth/auth";

export const metadata = { title: "Create account" };

export default async function RegisterPage() {
  const session = await getSessionUser();
  if (session?.emailVerified) redirect("/onboarding");
  return (
    <AuthShell
      title="Create your account"
      description="Sign up with a verified work email, then create your organization or accept an invitation to join one."
    >
      <AuthForm
        mode="signup"
        redirectTo="/onboarding"
        footer={
          <>
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-foreground underline">
              Sign in
            </Link>
          </>
        }
      />
    </AuthShell>
  );
}
