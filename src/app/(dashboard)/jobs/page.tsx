import Link from "next/link";
import { Briefcase, Plus, Search } from "lucide-react";
import { Badge, ButtonLink, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import { jobListQuerySchema, listJobs } from "@/server/services/jobs-service";
import { formatDate, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Jobs" };

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("view_jobs");
  const raw = await searchParams;
  const parsed = jobListQuerySchema.safeParse({ ...raw, page: raw.page ?? "1", pageSize: "50" });
  const query = parsed.success ? parsed.data : jobListQuerySchema.parse({});
  const result = await listJobs(staff, query);

  return (
    <>
      <PageHeader
        title="Jobs"
        description="Create, publish and monitor openings. Only published jobs appear in the public careers portal."
        actions={
          can(staff.role, "create_jobs") ? (
            <ButtonLink href="/jobs/new" variant="primary"><Plus className="h-4 w-4" /> New job</ButtonLink>
          ) : null
        }
      />

      <form method="get" action="/jobs" className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-[1fr_170px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input name="search" defaultValue={raw.search ?? ""} placeholder="Search title, description, department" aria-label="Search jobs" className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
        <select name="status" defaultValue={raw.status ?? "all"} aria-label="Status" className="h-9 rounded-md border border-input bg-background px-2 text-sm">
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="published">Published</option>
          <option value="paused">Paused</option>
          <option value="closed">Closed</option>
          <option value="archived">Archived</option>
        </select>
        <button type="submit" className="h-9 rounded-md border border-border px-4 text-sm font-medium hover:bg-muted">Filter</button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={<Briefcase className="h-5 w-5" />} title="No jobs found" description="Adjust filters or create a new job opening." />
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>Role</Th>
              <Th>Status</Th>
              <Th>Applications</Th>
              <Th>Hiring manager</Th>
              <Th>Published</Th>
              <Th className="text-right">Openings</Th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((job) => (
              <tr key={job.id} className="hover:bg-muted/30">
                <Td>
                  <Link href={`/jobs/${job.id}`} className="font-medium hover:underline">{job.title}</Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[job.department, job.location, stageLabel(job.employmentType)].filter(Boolean).join(" · ")}
                  </p>
                </Td>
                <Td><Badge className={statusBadgeClass(job.status)}>{job.status}</Badge></Td>
                <Td className="tabular-nums">{job.applicationCount} <span className="text-xs text-muted-foreground">({job.newApplicationCount} new)</span></Td>
                <Td>{job.hiringManagerName ?? <span className="text-muted-foreground">Unassigned</span>}</Td>
                <Td className="whitespace-nowrap text-muted-foreground">{job.publishedAt ? formatDate(job.publishedAt) : "—"}</Td>
                <Td className="text-right tabular-nums">{job.openings}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} job(s).</p>
    </>
  );
}
