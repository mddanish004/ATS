import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { withOrgTx, type Tx } from "@/server/db";
import { runAnalyticsInsightAgent, type AnalyticsInsight, type MetricsBundle } from "@/agents/analytics";

export const analyticsRangeSchema = z.object({
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

export type AnalyticsRange = z.infer<typeof analyticsRangeSchema>;

type ParsedRange = { from: Date | null; toExclusive: Date | null; fromIso: string | null; toIso: string | null };

function parseRange(input: AnalyticsRange): ParsedRange {
  const parse = (v: string | undefined, endOfDay: boolean): Date | null => {
    if (!v) return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw errors.validation("Invalid date range value");
    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return d;
  };
  const from = parse(input.from, false);
  const toExclusive = parse(input.to, true);
  if (from && toExclusive && toExclusive <= from) {
    throw errors.validation("The end of the date range must be after the start");
  }
  return {
    from,
    toExclusive,
    fromIso: from ? from.toISOString() : null,
    toIso: input.to ?? null,
  };
}

function scopeSql(staff: StaffContext): SQL {
  return staff.role === "hiring_manager"
    ? sql`and j.hiring_manager_id = ${staff.userId}`
    : sql``;
}

function rangeSql(columnName: string, range: ParsedRange): SQL {
  const parts: SQL[] = [];
  if (range.from) parts.push(sql`and ${sql.raw(columnName)} >= ${range.from}`);
  if (range.toExclusive) parts.push(sql`and ${sql.raw(columnName)} < ${range.toExclusive}`);
  return parts.length ? sql.join(parts, sql` `) : sql``;
}

async function scopedApps(tx: Tx, staff: StaffContext, range: ParsedRange) {
  return tx.execute(sql`
    select a.id, a.candidate_id, a.job_id, a.current_stage, a.status, a.source, a.applied_at,
           j.title as job_title, j.hiring_manager_id
    from applications a
    join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
    where a.organization_id = ${staff.organizationId}
      ${scopeSql(staff)}
      ${rangeSql("a.applied_at", range)}
  `);
}

export async function getOverview(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const apps = (await scopedApps(tx, staff, range)).rows as Array<{
      id: string; candidate_id: string; job_id: string; current_stage: string; status: string; source: string | null; applied_at: string;
    }>;

    const jobRows = await tx.execute(sql`
      select j.id, j.status, j.title, j.published_at, j.created_at
      from jobs j
      where j.organization_id = ${staff.organizationId} and j.deleted_at is null
        ${staff.role === "hiring_manager" ? sql`and j.hiring_manager_id = ${staff.userId}` : sql``}
    `);
    const jobsList = jobRows.rows as Array<{ id: string; status: string; title: string }>;

    const interviewsRows = await tx.execute(sql`
      select i.id, i.scheduled_start, i.status
      from interviews i
      join applications a on a.organization_id = i.organization_id and a.id = i.application_id
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      where i.organization_id = ${staff.organizationId} and i.status = 'scheduled' and i.scheduled_start >= now()
        ${scopeSql(staff)}
    `);
    const upcomingInterviews = interviewsRows.rows.length;

    // Offers issued: applications that entered offer/offer_pending (or are hired).
    const enteredOfferRes = await tx.execute(sql`
      select count(distinct h.application_id)::int as n
      from application_stage_history h
      join applications a on a.organization_id = h.organization_id and a.id = h.application_id
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      where h.organization_id = ${staff.organizationId}
        and h.new_stage in ('offer','offer_pending','hired')
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
    `);
    const offersIssued = Number((enteredOfferRes.rows[0] as { n?: number })?.n ?? 0);

    const totalApplications = apps.length;
    const hires = apps.filter((a) => a.status === "hired").length;
    const activeCandidates = new Set(apps.filter((a) => a.status === "active").map((a) => a.candidate_id)).size;
    const totalCandidates = new Set(apps.map((a) => a.candidate_id)).size;
    const activeJobs = jobsList.filter((j) => j.status === "published").length;
    const offersPending = apps.filter(
      (a) => a.status === "active" && (a.current_stage === "offer" || a.current_stage === "offer_pending"),
    ).length;

    const pendingApprovalsRes = await tx.execute(sql`
      select count(*)::int as n from approval_requests where organization_id = ${staff.organizationId} and status = 'pending'
    `);

    // Time to hire: hired applications; hire date is the first stage_history entry to 'hired'.
    const tthRes = await tx.execute(sql`
      select a.id, a.applied_at, min(h.created_at) as hired_at
      from applications a
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      left join application_stage_history h
        on h.organization_id = a.organization_id and h.application_id = a.id and h.new_stage = 'hired'
      where a.organization_id = ${staff.organizationId} and a.status = 'hired'
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by a.id, a.applied_at
    `);
    const tthDays = (tthRes.rows as Array<{ applied_at: string; hired_at: string | null }>)
      .filter((r) => r.hired_at)
      .map((r) => (new Date(r.hired_at as string).getTime() - new Date(r.applied_at).getTime()) / 86_400_000)
      .filter((d) => d >= 0);
    const avgTimeToHireDays = tthDays.length > 0 ? Number((tthDays.reduce((a, b) => a + b, 0) / tthDays.length).toFixed(1)) : null;

    // Time to fill: jobs with at least one hire in scope; days from published/created to first hire.
    const ttfRes = await tx.execute(sql`
      select j.id, coalesce(j.published_at, j.created_at) as opened_at, min(h.created_at) as first_hire_at
      from jobs j
      join applications a on a.organization_id = j.organization_id and a.job_id = j.id
      join application_stage_history h on h.organization_id = a.organization_id and h.application_id = a.id and h.new_stage = 'hired'
      where j.organization_id = ${staff.organizationId} and j.deleted_at is null
        ${staff.role === "hiring_manager" ? sql`and j.hiring_manager_id = ${staff.userId}` : sql``}
        ${rangeSql("a.applied_at", range)}
      group by j.id, coalesce(j.published_at, j.created_at)
    `);
    const ttfDays = (ttfRes.rows as Array<{ opened_at: string; first_hire_at: string | null }>)
      .filter((r) => r.first_hire_at)
      .map((r) => (new Date(r.first_hire_at as string).getTime() - new Date(r.opened_at).getTime()) / 86_400_000)
      .filter((d) => d >= 0);
    const avgTimeToFillDays = ttfDays.length > 0 ? Number((ttfDays.reduce((a, b) => a + b, 0) / ttfDays.length).toFixed(1)) : null;

    return {
      range: { from: range.fromIso, to: range.toIso },
      totalApplications,
      activeCandidates,
      activeJobs,
      totalCandidates,
      interviewsScheduled: upcomingInterviews,
      offersPending,
      offersIssued,
      hires,
      offerAcceptanceRate: offersIssued > 0 ? Number(((hires / offersIssued) * 100).toFixed(1)) : null,
      applicationToHireRate: totalApplications > 0 ? Number(((hires / totalApplications) * 100).toFixed(1)) : null,
      avgTimeToHireDays,
      avgTimeToFillDays,
      pendingApprovals: Number((pendingApprovalsRes.rows[0] as { n?: number })?.n ?? 0),
    };
  });
}

export async function getHiringFunnel(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const res = await tx.execute(sql`
      select h.new_stage as stage, count(distinct h.application_id)::int as entered
      from application_stage_history h
      join applications a on a.organization_id = h.organization_id and a.id = h.application_id
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      where h.organization_id = ${staff.organizationId}
        and h.new_stage in ('applied','screening','interview','offer','hired')
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by h.new_stage
    `);
    const counts = new Map((res.rows as Array<{ stage: string; entered: number }>).map((r) => [r.stage, Number(r.entered)]));
    const stages = ["applied", "screening", "interview", "offer", "hired"];
    return stages.map((stage, idx) => {
      const entered = counts.get(stage) ?? 0;
      const prev = idx > 0 ? counts.get(stages[idx - 1] ?? "") ?? 0 : null;
      const conversion = prev !== null && prev > 0 ? Number(((entered / prev) * 100).toFixed(1)) : null;
      return {
        stage,
        entered,
        conversionFromPrevious: conversion,
        dropOffFromPrevious: prev !== null && prev > 0 ? Number((100 - (entered / prev) * 100).toFixed(1)) : null,
      };
    });
  });
}

export async function getTimeToHireReport(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const overview = await getOverview(staff, rangeInput);
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const res = await tx.execute(sql`
      select a.id, a.applied_at, min(h.created_at) as hired_at, j.title as job_title, j.created_at as job_created_at,
             coalesce(j.published_at, j.created_at) as job_opened_at
      from applications a
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      join application_stage_history h
        on h.organization_id = a.organization_id and h.application_id = a.id and h.new_stage = 'hired'
      where a.organization_id = ${staff.organizationId} and a.status = 'hired'
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by a.id, j.title, j.created_at, j.published_at
      order by hired_at desc
    `);
    const records = (res.rows as Array<{ id: string; applied_at: string; hired_at: string; job_title: string; job_opened_at: string }>).map((r) => {
      const days = Number(((new Date(r.hired_at).getTime() - new Date(r.applied_at).getTime()) / 86_400_000).toFixed(1));
      const fill = Number(((new Date(r.hired_at).getTime() - new Date(r.job_opened_at).getTime()) / 86_400_000).toFixed(1));
      return { applicationId: r.id, jobTitle: r.job_title, appliedAt: r.applied_at, hiredAt: r.hired_at, daysToHire: days, daysToFill: Math.max(0, fill) };
    });
    const times = records.map((r) => r.daysToHire).sort((a, b) => a - b);
    const median = times.length === 0 ? null : times.length % 2 === 1 ? times[Math.floor(times.length / 2)]! : Number(((times[times.length / 2 - 1]! + times[times.length / 2]!) / 2).toFixed(1));
    return {
      range: overview.range,
      definition:
        "Time to Hire = hire timestamp (first stage-history entry to Hired) minus application submission time. Time to Fill = first hire timestamp minus job published time (or creation time if never published).",
      sampleSize: records.length,
      avgTimeToHireDays: overview.avgTimeToHireDays,
      medianTimeToHireDays: median,
      avgTimeToFillDays: overview.avgTimeToFillDays,
      records,
    };
  });
}

export async function getSourcePerformance(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const res = await tx.execute(sql`
      select coalesce(a.source, 'unknown') as source,
             count(distinct a.id)::int as total,
             count(distinct a.id) filter (where a.status = 'hired')::int as hires,
             count(distinct i.application_id)::int as interviewed,
             count(distinct h.application_id)::int as offered
      from applications a
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      left join interviews i on i.organization_id = a.organization_id and i.application_id = a.id and i.status <> 'cancelled'
      left join (
        select distinct organization_id, application_id
        from application_stage_history
        where new_stage in ('offer','offer_pending','hired')
      ) h on h.organization_id = a.organization_id and h.application_id = a.id
      where a.organization_id = ${staff.organizationId}
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by coalesce(a.source, 'unknown')
      order by total desc
    `);
    return (res.rows as Array<{ source: string; total: number; hires: number; interviewed: number; offered: number }>).map((r) => ({
      source: r.source,
      total: Number(r.total),
      interviewed: Number(r.interviewed),
      offered: Number(r.offered),
      hires: Number(r.hires),
      interviewRate: Number(r.total) > 0 ? Number(((Number(r.interviewed) / Number(r.total)) * 100).toFixed(1)) : 0,
      offerRate: Number(r.total) > 0 ? Number(((Number(r.offered) / Number(r.total)) * 100).toFixed(1)) : 0,
      hireRate: Number(r.total) > 0 ? Number(((Number(r.hires) / Number(r.total)) * 100).toFixed(1)) : 0,
    }));
  });
}

export async function getPipelineDistribution(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const byStageRes = await tx.execute(sql`
      select a.current_stage as stage, count(*)::int as count
      from applications a
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      where a.organization_id = ${staff.organizationId} and a.status = 'active'
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by a.current_stage
      order by count desc
    `);
    const byJobRes = await tx.execute(sql`
      select j.id as job_id, j.title,
             count(a.id)::int as total_applications,
             count(a.id) filter (where a.status = 'active')::int as active_applications,
             count(a.id) filter (where a.status = 'hired')::int as hires
      from jobs j
      left join applications a on a.organization_id = j.organization_id and a.job_id = j.id
        ${rangeSql("a.applied_at", range)}
      where j.organization_id = ${staff.organizationId} and j.deleted_at is null
        ${staff.role === "hiring_manager" ? sql`and j.hiring_manager_id = ${staff.userId}` : sql``}
      group by j.id, j.title
      order by total_applications desc
      limit 25
    `);
    return {
      byStage: (byStageRes.rows as Array<{ stage: string; count: number }>).map((r) => ({ stage: r.stage, count: Number(r.count) })),
      byJob: (byJobRes.rows as Array<Record<string, unknown>>).map((r) => ({
        jobId: r.job_id,
        title: r.title,
        totalApplications: Number(r.total_applications),
        activeApplications: Number(r.active_applications),
        hires: Number(r.hires),
      })),
    };
  });
}

export async function getWeeklyTrends(staff: StaffContext, rangeInput: AnalyticsRange = {}) {
  const range = parseRange(rangeInput);
  return withOrgTx(staff.organizationId, async (tx) => {
    const res = await tx.execute(sql`
      select to_char(date_trunc('week', a.applied_at), 'YYYY-MM-DD') as week,
             count(*)::int as applications,
             count(*) filter (where a.status = 'hired')::int as hires
      from applications a
      join jobs j on j.organization_id = a.organization_id and j.id = a.job_id
      where a.organization_id = ${staff.organizationId}
        ${scopeSql(staff)}
        ${rangeSql("a.applied_at", range)}
      group by date_trunc('week', a.applied_at)
      order by date_trunc('week', a.applied_at) asc
      limit 16
    `);
    return (res.rows as Array<{ week: string; applications: number; hires: number }>).map((r) => ({
      week: r.week,
      applications: Number(r.applications),
      hires: Number(r.hires),
    }));
  });
}

export async function getFullAnalyticsBundle(staff: StaffContext, rangeInput: AnalyticsRange = {}): Promise<MetricsBundle> {
  const range = parseRange(rangeInput);
  const rangeOut = { from: range.fromIso, to: range.toIso };
  const [overview, funnel, timeToHire, sourcePerformance, pipeline, trends] = await Promise.all([
    getOverview(staff, rangeInput),
    getHiringFunnel(staff, rangeInput),
    getTimeToHireReport(staff, rangeInput),
    getSourcePerformance(staff, rangeInput),
    getPipelineDistribution(staff, rangeInput),
    getWeeklyTrends(staff, rangeInput),
  ]);
  return {
    range: rangeOut,
    overview: overview as unknown as Record<string, unknown>,
    funnel,
    timeToHire: timeToHire as unknown as Record<string, unknown>,
    sourcePerformance,
    pipeline,
    trends,
  };
}

export async function getAnalyticsInsights(
  staff: StaffContext,
  input: AnalyticsRange & { question?: string },
): Promise<AnalyticsInsight & { modelName: string; metrics: MetricsBundle }> {
  const metrics = await getFullAnalyticsBundle(staff, { from: input.from, to: input.to });
  const insight = await runAnalyticsInsightAgent({
    organizationId: staff.organizationId,
    userId: staff.userId,
    question: input.question,
    metrics,
  });
  return { ...insight, metrics };
}
