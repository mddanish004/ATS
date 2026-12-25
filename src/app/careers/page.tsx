import Link from "next/link";
import { ArrowRight, MapPin, Search } from "lucide-react";
import { Badge } from "@/components/ui";
import { listPublishedJobs } from "@/server/services/jobs-service";
import { formatDate, formatSalary, stageLabel } from "@/lib/utils";

export const metadata = { title: "Careers" };
export const dynamic = "force-dynamic";

export default async function CareersHomePage() {
  const jobs = await listPublishedJobs();
  const featured = jobs.slice(0, 6);
  return (
    <div>
      <section className="border-b border-border bg-card">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Open roles</p>
          <h1 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
            Find your next role and apply in minutes.
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
            Browse published openings across hiring organizations. Apply with your profile and resume, then track every
            application in one candidate portal.
          </p>
          <form action="/careers/jobs" method="get" className="mt-6 flex max-w-xl items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                name="q"
                placeholder="Search role, skill or department"
                aria-label="Search open roles"
                className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <button type="submit" className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">
              Search
            </button>
          </form>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold tracking-tight">Open positions</h2>
          <Link href="/careers/jobs" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            View all {jobs.length > 0 ? `(${jobs.length})` : ""} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        {featured.length === 0 ? (
          <p className="mt-6 rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No published roles right now. Check back soon.
          </p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {featured.map((job) => {
              const salary = formatSalary(job.salaryMin, job.salaryMax);
              return (
                <li key={job.id}>
                  <Link
                    href={`/careers/jobs/${job.slug}`}
                    className="block rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/30 hover:bg-muted/30"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">{job.title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{job.organizationName}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge>{job.workplaceType}</Badge>
                        <Badge>{stageLabel(job.employmentType)}</Badge>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {job.location ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" /> {job.location}
                        </span>
                      ) : null}
                      {salary ? <span>{salary}</span> : null}
                      {job.publishedAt ? <span>Published {formatDate(job.publishedAt)}</span> : null}
                    </div>
                    {job.requiredSkills.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {job.requiredSkills.slice(0, 6).map((s) => (
                          <Badge key={s} className="border-border bg-background text-muted-foreground">{s}</Badge>
                        ))}
                      </div>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
