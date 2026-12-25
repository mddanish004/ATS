import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { FileText, LayoutDashboard, UserRound } from "lucide-react";
import { SignOutButton } from "@/components/signout-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { isAppError } from "@/lib/errors";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate } from "@/server/auth/guards";

export default async function CandidatePortalLayout({ children }: { children: ReactNode }) {
  const session = await getSessionUser();
  if (!session) redirect("/candidate/login");
  let candidate;
  try {
    candidate = await requireCandidate();
  } catch (err) {
    if (isAppError(err)) {
      if (err.code === "EMAIL_NOT_VERIFIED" || err.code === "UNAUTHENTICATED") redirect("/candidate/login");
      redirect("/candidate/register");
    }
    throw err;
  }

  const nav = [
    { href: "/candidate/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/candidate/applications", label: "Applications", icon: FileText },
    { href: "/candidate/profile", label: "Profile & resumes", icon: UserRound },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <Link href="/candidate/dashboard" className="text-sm font-semibold tracking-tight">
            Candidate Portal
          </Link>
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Candidate navigation">
            {nav.map((item) => (
              <Link key={item.href} href={item.href} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                <item.icon className="h-3.5 w-3.5" /> {item.label}
              </Link>
            ))}
            <Link href="/careers/jobs" className="rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              Browse jobs
            </Link>
          </nav>
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">{candidate.session.email}</span>
            <ThemeToggle />
            <SignOutButton redirectTo="/candidate/login" />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="space-y-6">{children}</div>
      </main>
    </div>
  );
}
