import Link from "next/link";
import type { ReactNode } from "react";
import { BriefcaseBusiness } from "lucide-react";
import { getSessionUser } from "@/server/auth/auth";
import { ThemeToggle } from "@/components/theme-toggle";

export default async function CareersLayout({ children }: { children: ReactNode }) {
  const session = await getSessionUser();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/careers" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-[11px] font-bold text-primary-foreground">
              <BriefcaseBusiness className="h-3.5 w-3.5" />
            </span>
            Careers
          </Link>
          <nav className="flex items-center gap-3 text-sm">
            <Link href="/careers/jobs" className="text-muted-foreground hover:text-foreground">
              Open roles
            </Link>
            {session ? (
              <Link href="/candidate/dashboard" className="font-medium hover:underline">
                Candidate portal
              </Link>
            ) : (
              <>
                <Link href="/candidate/login" className="font-medium hover:underline">
                  Candidate sign in
                </Link>
                <Link
                  href="/candidate/register"
                  className="hidden rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted sm:inline-flex"
                >
                  Register
                </Link>
              </>
            )}
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-5 text-xs text-muted-foreground sm:flex-row sm:px-6">
          <span>Agentic ATS · Candidate careers portal</span>
          <span className="flex gap-3">
            <Link href="/" className="hover:text-foreground">Home</Link>
            <Link href="/login" className="hover:text-foreground">Recruiter sign in</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
