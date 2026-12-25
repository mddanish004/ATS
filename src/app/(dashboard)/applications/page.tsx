import Link from "next/link";
import { GitBranch, LayoutGrid, List, Search } from "lucide-react";
import { PipelineBoard, type PipelineItem } from "@/components/pipeline-board";
import { Badge, ButtonLink, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import {
  applicationListQuerySchema,
  listApplications,
} from "@/server/services/applications-service";
import { formatDate, scoreBadgeClass, stageBadgeClass, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Applications" };

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("view_candidates");
  const raw = await searchParams;
  const view = raw.view === "table" ? "table" : "kanban";
  const canMove = can(staff.role, "manage_applications");

  const parsed = applicationListQuerySchema.safeParse({
    page: raw.page ?? "1",
    pageSize: view === "table" ? "50" : "100",
    search: raw.search,
    stage: raw.stage,
    jobId: raw.jobId,
  });
  const query = parsed.success ? parsed.data : applicationListQuerySchema.parse({});
  const result = await listApplications(staff, query);

  const boardItems: PipelineItem[] = result.items.map((a) => ({
    id: a.id,
    candidateId: a.candidateId,
    candidateName: a.candidateName,
    candidateHeadline: a.candidateHeadline,
    jobId: a.jobId,
    jobTitle: a.jobTitle,
    currentStage: a.currentStage,
    status: a.status,
    appliedAt: new Date(a.appliedAt).toISOString(),
    overallScore: a.overallScore,
  }));

  function viewHref(nextView: "kanban" | "table") {
    const params = new URLSearchParams();
    params.set("view", nextView);
    if (raw.search) params.set("search", raw.search);
    if (raw.stage) params.set("stage", raw.stage);
    return `/applications?${params.toString()}`;
  }

  return (
    <>
      <PageHeader
        title="Applications"
        description="Drag candidates between stages or switch to the table view. Every transition is validated on the backend, audited and recorded in stage history."
        actions={
          <div className="inline-flex rounded-md border border-border p-0.5">
            <Link href={viewHref("kanban")} className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium ${view === "kanban" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <LayoutGrid className="h-3.5 w-3.5" /> Board
            </Link>
            <Link href={viewHref("table")} className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium ${view === "table" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <List className="h-3.5 w-3.5" /> Table
            </Link>
          </div>
        }
      />

      <form method="get" action="/applications" className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-[1fr_180px_auto]">
        <input type="hidden" name="view" value={view} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input name="search" defaultValue={raw.search ?? ""} placeholder="Candidate or job title" aria-label="Search applications" className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
        <select name="stage" defaultValue={raw.stage ?? ""} aria-label="Stage" className="h-9 rounded-md border border-input bg-background px-2 text-sm">
          <option value="">All stages</option>
          {["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn"].map((s) => (
            <option key={s} value={s}>{stageLabel(s)}</option>
          ))}
        </select>
        <button type="submit" className="h-9 rounded-md border border-border px-4 text-sm font-medium hover:bg-muted">Apply filters</button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={<GitBranch className="h-5 w-5" />} title="No applications found" description="Applications appear here when candidates apply through the careers portal or are added by recruiters." />
      ) : view === "kanban" ? (
        <>
          <PipelineBoard items={boardItems} canMove={canMove} />
          <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} application(s). Board displays up to 100 applications; use filters or the table view for more.</p>
        </>
      ) : (
        <>
          <TableWrap>
            <thead>
              <tr>
                <Th>Candidate</Th>
                <Th>Job</Th>
                <Th>Stage</Th>
                <Th>Status</Th>
                <Th>Applied</Th>
                <Th className="text-right">Match</Th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((app) => (
                <tr key={app.id} className="hover:bg-muted/30">
                  <Td>
                    <Link href={`/candidates/${app.candidateId}`} className="font-medium hover:underline">{app.candidateName}</Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">{app.candidateEmail}</p>
                  </Td>
                  <Td>
                    <Link href={`/jobs/${app.jobId}`} className="hover:underline">{app.jobTitle}</Link>
                    <p className="mt-0.5 text-xs text-muted-foreground">Source: {app.source.replace(/_/g, " ")}</p>
                  </Td>
                  <Td><Badge className={stageBadgeClass(app.currentStage)}>{stageLabel(app.currentStage)}</Badge></Td>
                  <Td><Badge className={statusBadgeClass(app.status)}>{app.status}</Badge></Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{formatDate(app.appliedAt)}</Td>
                  <Td className="text-right">
                    {app.overallScore ? <Badge className={scoreBadgeClass(app.overallScore)}>{Number(app.overallScore).toFixed(1)}</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} application(s).</p>
        </>
      )}
    </>
  );
}
