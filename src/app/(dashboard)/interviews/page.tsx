import Link from "next/link";
import { CalendarDays, Plus } from "lucide-react";
import { Badge, ButtonLink, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import { listInterviews } from "@/server/services/interview-service";
import { currentTimeMs, formatDateTime, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Interviews" };

export default async function InterviewsPage() {
  const staff = await requireStaffPage("view_candidates");
  const result = await listInterviews(staff, { page: 1, pageSize: 100 });
  const now = currentTimeMs();
  const upcoming = result.items.filter((i) => new Date(i.scheduledStart).getTime() >= now && i.status !== "cancelled");
  const past = result.items.filter((i) => new Date(i.scheduledStart).getTime() < now || i.status === "cancelled");
  const canSchedule = can(staff.role, "schedule_interviews");

  function table(rows: typeof result.items) {
    return (
      <TableWrap>
        <thead>
          <tr>
            <Th>When (UTC)</Th>
            <Th>Candidate</Th>
            <Th>Role</Th>
            <Th>Type</Th>
            <Th>Interviewer</Th>
            <Th>Status</Th>
            <Th className="text-right">Feedback</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id} className="hover:bg-muted/30">
              <Td className="whitespace-nowrap">
                <Link href={`/interviews/${i.id}`} className="font-medium hover:underline">{formatDateTime(i.scheduledStart)}</Link>
                <p className="mt-0.5 text-xs text-muted-foreground">{i.timezone}</p>
              </Td>
              <Td><Link href={`/candidates/${i.candidateId}`} className="hover:underline">{i.candidateName}</Link></Td>
              <Td>{i.jobTitle}</Td>
              <Td>{stageLabel(i.interviewType)}</Td>
              <Td>{i.interviewerName ?? "—"}</Td>
              <Td><Badge className={statusBadgeClass(i.status)}>{i.status}</Badge></Td>
              <Td className="text-right tabular-nums">
                {i.feedbackCount > 0 ? `${i.feedbackCount} submitted` : "—"}
                {i.hasSummary ? <span className="ml-1 text-xs text-emerald-700 dark:text-emerald-400">· summarized</span> : null}
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    );
  }

  return (
    <>
      <PageHeader
        title="Interviews"
        description="Schedule interviews, generate role-specific question kits, collect structured feedback and review AI summaries."
        actions={canSchedule ? <ButtonLink href="/interviews/new" variant="primary"><Plus className="h-4 w-4" /> Schedule interview</ButtonLink> : null}
      />
      {result.items.length === 0 ? (
        <EmptyState icon={<CalendarDays className="h-5 w-5" />} title="No interviews yet" description="Schedule an interview from an active application." action={canSchedule ? <ButtonLink href="/interviews/new" variant="primary">Schedule interview</ButtonLink> : undefined} />
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Upcoming ({upcoming.length})</h2>
            {upcoming.length === 0 ? <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No upcoming interviews.</p> : table(upcoming)}
          </section>
          {past.length > 0 ? (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Past &amp; cancelled ({past.length})</h2>
              {table(past)}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
