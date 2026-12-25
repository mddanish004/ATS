import Link from "next/link";
import {
  Bot,
  Briefcase,
  CalendarDays,
  CheckSquare,
  Clock,
  FileText,
  Users,
} from "lucide-react";
import {
  Badge,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  StatCard,
} from "@/components/ui";
import { getFullAnalyticsBundle } from "@/server/services/analytics-service";
import { deterministicInsight } from "@/agents/analytics";
import { listApplications } from "@/server/services/applications-service";
import { listInterviews } from "@/server/services/interview-service";
import { listApprovals } from "@/server/services/approvals-service";
import { can } from "@/server/auth/permissions";
import { requireStaffPage } from "@/server/auth/page-guards";
import {
  formatDate,
  formatDateTime,
  formatNumber,
  stageBadgeClass,
  stageLabel,
  statusBadgeClass,
} from "@/lib/utils";

export const metadata = { title: "Overview" };

export default async function DashboardPage() {
  const staff = await requireStaffPage();
  const bundle = await getFullAnalyticsBundle(staff);
  const overview = bundle.overview as unknown as {
    totalApplications: number;
    activeCandidates: number;
    activeJobs: number;
    interviewsScheduled: number;
    offersPending: number;
    hires: number;
    avgTimeToHireDays: number | null;
    pendingApprovals: number;
    totalCandidates: number;
  };
  const insight = deterministicInsight(bundle);

  const [recentApps, upcoming, pendingApprovals] = await Promise.all([
    listApplications(staff, { page: 1, pageSize: 6 }),
    listInterviews(staff, { page: 1, pageSize: 4, upcoming: "true", status: "scheduled" }),
    can(staff.role, "decide_approvals")
      ? listApprovals(staff, { page: 1, pageSize: 4, status: "pending" })
      : Promise.resolve(null),
  ]);

  const maxFunnel = Math.max(1, ...bundle.funnel.map((f) => f.entered));

  return (
    <>
      <PageHeader
        title="Overview"
        description={`Recruitment performance for ${staff.organizationName}. Metrics are computed from stored ATS records.`}
        actions={
          <>
            {can(staff.role, "create_jobs") ? (
              <ButtonLink href="/jobs/new" variant="outline">New job</ButtonLink>
            ) : null}
            <ButtonLink href="/copilot" variant="primary">
              <Bot className="h-4 w-4" /> Ask Copilot
            </ButtonLink>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active jobs" value={formatNumber(overview.activeJobs)} hint="Published openings" icon={<Briefcase className="h-4 w-4" />} />
        <StatCard label="Total applications" value={formatNumber(overview.totalApplications)} hint={`${formatNumber(overview.activeCandidates)} active candidates`} icon={<FileText className="h-4 w-4" />} />
        <StatCard label="Interviews scheduled" value={formatNumber(overview.interviewsScheduled)} hint="Upcoming interviews" icon={<CalendarDays className="h-4 w-4" />} />
        <StatCard label="Offers pending" value={formatNumber(overview.offersPending)} hint={`${formatNumber(overview.hires)} hired`} />
        <StatCard label="Hires" value={formatNumber(overview.hires)} hint="Confirmed hires in stored data" icon={<Users className="h-4 w-4" />} />
        <StatCard label="Avg. time to hire" value={overview.avgTimeToHireDays !== null ? `${overview.avgTimeToHireDays} days` : "—"} hint="Application → hired" icon={<Clock className="h-4 w-4" />} />
        <StatCard label="Pending approvals" value={formatNumber(pendingApprovals ? pendingApprovals.total : overview.pendingApprovals)} hint="Human decisions required" icon={<CheckSquare className="h-4 w-4" />} />
        <StatCard label="Candidates" value={formatNumber(overview.totalCandidates)} hint="Distinct applicants in scope" />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Hiring funnel</CardTitle>
              <Link href="/analytics" className="text-xs font-medium text-muted-foreground hover:text-foreground">View analytics →</Link>
            </div>
            <p className="text-xs text-muted-foreground">Applications entering each stage, and conversion from the previous stage.</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {bundle.funnel.map((step) => (
              <div key={step.stage}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{stageLabel(step.stage)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {step.entered}
                    {step.conversionFromPrevious !== null ? ` · ${step.conversionFromPrevious}% conv.` : ""}
                  </span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary/80"
                    style={{ width: `${Math.max(2, (step.entered / maxFunnel) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5"><Bot className="h-4 w-4" /> AI recommendations</CardTitle>
            <p className="text-xs text-muted-foreground">Deterministic insights from stored metrics — no invented numbers.</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="leading-6">{insight.summary}</p>
            {insight.bottlenecks.length > 0 ? (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Watch</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {insight.bottlenecks.slice(0, 3).map((b, i) => <li key={i} className="leading-6">• {b}</li>)}
                </ul>
              </div>
            ) : null}
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Suggested next steps</p>
              <ul className="mt-1 space-y-1 text-sm">
                {insight.recommendations.slice(0, 3).map((r, i) => <li key={i} className="leading-6">• {r}</li>)}
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Recent applications</CardTitle>
              <Link href="/applications" className="text-xs font-medium text-muted-foreground hover:text-foreground">Open pipeline →</Link>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {recentApps.items.length === 0 ? (
              <EmptyState className="m-4 border-0" icon={<FileText className="h-5 w-5" />} title="No applications yet" description="Applications will appear here once candidates apply." />
            ) : (
              <ul className="divide-y divide-border">
                {recentApps.items.map((app) => (
                  <li key={app.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                    <div className="min-w-0">
                      <Link href={`/candidates/${app.candidateId}`} className="text-sm font-medium hover:underline">{app.candidateName}</Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">{app.jobTitle} · {formatDate(app.appliedAt)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {app.overallScore ? <Badge className={statusBadgeClass("active")}>Match {Number(app.overallScore).toFixed(0)}</Badge> : null}
                      <Badge className={stageBadgeClass(app.currentStage)}>{stageLabel(app.currentStage)}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Pending approvals</CardTitle>
                {pendingApprovals ? (
                  <Link href="/approvals" className="text-xs font-medium text-muted-foreground hover:text-foreground">Approval Center →</Link>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {!pendingApprovals ? (
                <p className="text-sm text-muted-foreground">Approvals are handled by recruiters and administrators.</p>
              ) : pendingApprovals.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">No pending approvals. External actions stay blocked until someone approves them.</p>
              ) : (
                pendingApprovals.items.map((a) => (
                  <Link key={a.id} href="/approvals" className="block rounded-md border border-border p-3 text-sm hover:bg-muted/40">
                    <p className="font-medium">{a.actionType.replace(/_/g, " ")}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">Expires {formatDateTime(a.expiresAt)}</p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Upcoming interviews</CardTitle>
                <Link href="/interviews" className="text-xs font-medium text-muted-foreground hover:text-foreground">All interviews →</Link>
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {upcoming.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">No upcoming interviews scheduled.</p>
              ) : (
                upcoming.items.map((i) => (
                  <Link key={i.id} href={`/interviews/${i.id}`} className="block rounded-md border border-border p-3 text-sm hover:bg-muted/40">
                    <p className="font-medium">{i.candidateName} · {i.jobTitle}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{i.interviewType.replace(/_/g, " ")} · {formatDateTime(i.scheduledStart)} · {i.interviewerName ?? "Interviewer"}</p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
