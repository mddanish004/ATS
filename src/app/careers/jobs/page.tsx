import Link from "next/link";
import { Briefcase, MapPin, Search } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui";
import { listPublishedJobs } from "@/server/services/jobs-service";
import { formatDate, formatSalary, stageLabel } from "@/lib/utils";

export const metadata = { title: "Open roles" };
export const dynamic = "force-dynamic";

export default async function CareersJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; location?: string; department?: string }>;
}) {
  const params = await searchParams;
  const jobs = await listPublishedJobs({
    search: params.q?.trim() || undefined,
    location: params.location?.trim() || undefined,
    department: params.department?.trim() || undefined,
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Open roles</h1>
      <p className="mt-1 text-sm text-muted-foreground">{jobs.length} published position{jobs.length === 1 ? "" : "s"}</p>

      <form method="get" action="/careers/jobs" className="mt-5 grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Role, skill or keyword"
            aria-label="Search keyword"
            className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <input
          name="department"
          defaultValue={params.department ?? ""}
          placeholder="Department"
          aria-label="Department"
          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <input
          name="location"
          defaultValue={params.location ?? ""}
          placeholder="Location"
          aria-label="Location"
          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button type="submit" className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">
          Filter
        </button>
      </form>

      {jobs.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={<Briefcase className="h-5 w-5" />}
          title="No roles match your filters"
          description="Try a different keyword or clear the filters."
          action={<Link href="/careers/jobs" className="text-sm font-medium underline">Clear filters</Link>}
        />
      ) : (
        <ul className="mt-5 grid gap-3">
          {jobs.map((job) => {
            const salary = formatSalary(job.salaryMin, job.salaryMax);
            return (
              <li key={job.id}>
                <Link href={`/careers/jobs/${job.slug}`} className="block rounded-lg border border-border bg-card p-4 hover:border-foreground/30 hover:bg-muted/30">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{job.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{job.organizationName}{job.department ? ` · ${job.department}` : ""}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge>{job.workplaceType}</Badge>
                      <Badge>{stageLabel(job.employmentType)}</Badge>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {job.location ? <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{job.location}</span> : null}
                    {job.minExperience !== null || job.maxExperience !== null ? (
                      <span>{job.minExperience ? Number(job.minExperience) : 0}–{job.maxExperience ? Number(job.maxExperience) : "any"} yrs</span>
                    ) : null}
                    {salary ? <span>{salary}</span> : null}
                    {job.publishedAt ? <span>{formatDate(job.publishedAt)}</span> : null}
                  </div>
                  {job.requiredSkills.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {job.requiredSkills.slice(0, 8).map((s) => (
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
    </div>
  );
}
