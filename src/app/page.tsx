import Link from "next/link";
import { ArrowRight, Bot, GitBranch, ShieldCheck } from "lucide-react";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-8">
      <header className="flex items-center justify-between">
        <span className="text-sm font-semibold tracking-tight">Agentic ATS</span>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/careers" className="text-muted-foreground hover:text-foreground">
            Careers
          </Link>
          <Link
            href="/login"
            className="rounded-md border border-border px-3 py-1.5 font-medium hover:bg-muted"
          >
            Sign in
          </Link>
        </nav>
      </header>
      <section className="flex flex-1 flex-col justify-center py-24">
        <p className="text-sm font-medium text-muted-foreground">Recruitment operations platform</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          An applicant tracking system with an AI copilot and controlled automation.
        </h1>
        <p className="mt-5 max-w-2xl text-base leading-7 text-muted-foreground">
          Manage jobs, candidates and interviews in one place. Explainable matching, a recruiter
          copilot, durable workflows and a human approval gate for every external action.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/careers"
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Browse open roles <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
          >
            Recruiter sign in
          </Link>
        </div>
        <dl className="mt-16 grid max-w-3xl gap-6 sm:grid-cols-3">
          {[
            { icon: Bot, title: "Explainable matching", text: "Evidence-backed scores with recruiter review." },
            { icon: GitBranch, title: "Durable workflows", text: "Retries, audit traces and approval checkpoints." },
            { icon: ShieldCheck, title: "Tenant isolation", text: "RBAC plus Postgres row-level security." },
          ].map((item) => (
            <div key={item.title} className="rounded-lg border border-border bg-card p-4">
              <item.icon className="h-5 w-5 text-muted-foreground" />
              <dt className="mt-3 text-sm font-medium">{item.title}</dt>
              <dd className="mt-1 text-sm text-muted-foreground">{item.text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
