import { AnalyticsInsights } from "@/components/analytics-insights";
import { Badge, Card, CardContent, CardHeader, CardTitle, PageHeader, StatCard, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { getFullAnalyticsBundle } from "@/server/services/analytics-service";
import { deterministicInsight } from "@/agents/analytics";
import { formatDateTime, formatNumber, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("view_analytics");
  const raw = await searchParams;
  const from = raw.from?.trim() || undefined;
  const to = raw.to?.trim() || undefined;
  const bundle = await getFullAnalyticsBundle(staff, { from, to });
  const insight = deterministicInsight(bundle);
  const overview = bundle.overview as unknown as Record<string, number | null | undefined>;
  const timeToHire = bundle.timeToHire as unknown as {
    definition?: string;
    sampleSize?: number;
    avgTimeToHireDays?: number | null;
    medianTimeToHireDays?: number | null;
    avgTimeToFillDays?: number | null;
    records?: Array<{ applicationId: string; jobTitle: string; hiredAt: string; daysToHire: number; daysToFill: number }>;
  };
  const maxFunnel = Math.max(1, ...bundle.funnel.map((f) => f.entered));
  const maxTrend = Math.max(1, ...bundle.trends.map((t) => t.applications));

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Deterministic recruitment metrics from stored application events. Date ranges apply to application submission time (UTC)."
      />

      <form method="get" action="/analytics" className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          From
          <input type="date" name="from" defaultValue={from ?? ""} className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground" />
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          To
          <input type="date" name="to" defaultValue={to ?? ""} className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground" />
        </label>
        <button type="submit" className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">Apply range</button>
        <a href="/analytics" className="inline-flex h-9 items-center justify-center rounded-md border border-border px-4 text-sm font-medium hover:bg-muted">All time</a>
      </form>
      <p className="text-xs text-muted-foreground">
        Showing: {from || to ? `${from ?? "start"} → ${to ?? "now"} (UTC)` : "All stored records"}. Definitions: Time to Hire = Hired timestamp − application time; Time to Fill = first hire − job publish time; Offer Acceptance = hires ÷ offers issued.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total applications" value={formatNumber(overview.totalApplications)} />
        <StatCard label="Active candidates" value={formatNumber(overview.activeCandidates)} />
        <StatCard label="Active jobs" value={formatNumber(overview.activeJobs)} />
        <StatCard label="Hires" value={formatNumber(overview.hires)} hint={`${formatNumber(overview.offersIssued)} offers issued`} />
        <StatCard label="Offer acceptance rate" value={overview.offerAcceptanceRate !== null && overview.offerAcceptanceRate !== undefined ? `${overview.offerAcceptanceRate}%` : "—"} />
        <StatCard label="Application → hire rate" value={overview.applicationToHireRate !== null && overview.applicationToHireRate !== undefined ? `${overview.applicationToHireRate}%` : "—"} />
        <StatCard label="Avg. time to hire" value={overview.avgTimeToHireDays !== null && overview.avgTimeToHireDays !== undefined ? `${overview.avgTimeToHireDays} days` : "—"} hint={timeToHire.medianTimeToHireDays !== null && timeToHire.medianTimeToHireDays !== undefined ? `Median ${timeToHire.medianTimeToHireDays} days` : undefined} />
        <StatCard label="Avg. time to fill" value={overview.avgTimeToFillDays !== null && overview.avgTimeToFillDays !== undefined ? `${overview.avgTimeToFillDays} days` : "—"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Hiring funnel</CardTitle>
            <p className="text-xs text-muted-foreground">Applications entering each stage (distinct applications).</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {bundle.funnel.map((step) => (
              <div key={step.stage}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{stageLabel(step.stage)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {step.entered}
                    {step.conversionFromPrevious !== null ? ` · ${step.conversionFromPrevious}% from prev (${step.dropOffFromPrevious}% drop)` : ""}
                  </span>
                </div>
                <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary/80" style={{ width: `${Math.max(2, (step.entered / maxFunnel) * 100)}%` }} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <AnalyticsInsights initial={insight} from={from} to={to} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Source performance</CardTitle>
            <p className="text-xs text-muted-foreground">Conversion rates by application source.</p>
          </CardHeader>
          <CardContent className="p-0">
            <TableWrap className="rounded-none border-0">
              <thead>
                <tr>
                  <Th>Source</Th>
                  <Th className="text-right">Apps</Th>
                  <Th className="text-right">Interviewed</Th>
                  <Th className="text-right">Offered</Th>
                  <Th className="text-right">Hires</Th>
                  <Th className="text-right">Hire rate</Th>
                </tr>
              </thead>
              <tbody>
                {bundle.sourcePerformance.length === 0 ? (
                  <tr><Td className="text-muted-foreground">No source data in range.</Td></tr>
                ) : (
                  bundle.sourcePerformance.map((s) => (
                    <tr key={String(s.source)}>
                      <Td className="font-medium">{String(s.source).replace(/_/g, " ")}</Td>
                      <Td className="text-right tabular-nums">{Number(s.total)}</Td>
                      <Td className="text-right tabular-nums">{Number(s.interviewed)}</Td>
                      <Td className="text-right tabular-nums">{Number(s.offered)}</Td>
                      <Td className="text-right tabular-nums">{Number(s.hires)}</Td>
                      <Td className="text-right tabular-nums">{Number(s.hireRate)}%</Td>
                    </tr>
                  ))
                )}
              </tbody>
            </TableWrap>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Weekly application volume</CardTitle>
            <p className="text-xs text-muted-foreground">Applications submitted per week, with hires.</p>
          </CardHeader>
          <CardContent>
            {bundle.trends.length === 0 ? (
              <p className="text-sm text-muted-foreground">No trend data in range.</p>
            ) : (
              <div className="flex h-44 items-end gap-2">
                {bundle.trends.map((t) => (
                  <div key={t.week} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex h-32 w-full items-end justify-center gap-1">
                      <div className="w-4 rounded-t bg-primary/80" style={{ height: `${Math.max(3, (t.applications / maxTrend) * 100)}%` }} title={`${t.applications} applications`} />
                      <div className="w-2 rounded-t bg-emerald-600/80" style={{ height: `${Math.max(2, (t.hires / maxTrend) * 100)}%` }} title={`${t.hires} hires`} />
                    </div>
                    <span className="text-[10px] text-muted-foreground">{t.week.slice(5)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex gap-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary/80" /> Applications</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-emerald-600/80" /> Hires</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Current pipeline distribution</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {bundle.pipeline.byStage.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active applications in range.</p>
            ) : (
              bundle.pipeline.byStage.map((s) => (
                <div key={s.stage} className="flex items-center justify-between text-sm">
                  <Badge className={statusBadgeClass(s.stage)}>{stageLabel(s.stage)}</Badge>
                  <span className="tabular-nums">{s.count}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Time to hire records</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {!timeToHire.records || timeToHire.records.length === 0 ? (
              <p className="text-muted-foreground">No hires recorded in this range.</p>
            ) : (
              timeToHire.records.slice(0, 8).map((r) => (
                <div key={r.applicationId} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                  <span className="truncate font-medium">{r.jobTitle}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">Hired {formatDateTime(r.hiredAt)} · {r.daysToHire}d to hire · {r.daysToFill}d to fill</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
