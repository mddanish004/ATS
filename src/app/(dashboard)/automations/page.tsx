import Link from "next/link";
import { Workflow } from "lucide-react";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import {
  listWorkflows,
  workflowListQuerySchema,
} from "@/server/services/workflow-service";
import { formatDateTime, stageLabel, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Automations" };

export default async function AutomationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("manage_workflows");
  const raw = await searchParams;
  const parsed = workflowListQuerySchema.safeParse({ status: raw.status ?? "all", workflowType: raw.type ?? "all", page: "1", pageSize: "50" });
  const query = parsed.success ? parsed.data : workflowListQuerySchema.parse({});
  const result = await listWorkflows(staff, query);

  return (
    <>
      <PageHeader
        title="Automations"
        description="Durable workflows run in the background with persisted steps, idempotent actions, approval checkpoints and full execution traces."
      />

      <Card>
        <CardHeader><CardTitle>Active automation triggers</CardTitle></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
          {[
            ["New application submitted", "Validate → acknowledgement → parse resume → match → screening → notify recruiter"],
            ["Resume uploaded", "Parse PDF/DOCX → extract structured profile → recalculate matches → notify"],
            ["Job created or published", "Analyze description and requirements → request approval before applying changes"],
            ["Application stage changed", "Draft candidate status/offer/rejection email → require approval → execute once"],
            ["Interview scheduled or rescheduled", "Request calendar event and invitation approvals → execute after approval"],
            ["Interview feedback submitted", "Summarize feedback themes and conflicts → notify recruiter"],
            ["Candidate non-response (daily cron)", "Detect inactivity within thresholds and limits → draft follow-up → require approval"],
          ].map(([title, text]) => (
            <div key={title} className="rounded-md border border-border p-3">
              <p className="font-medium">{title}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{text}</p>
            </div>
          ))}
        </CardContent>
      </Card>

      {result.items.length === 0 ? (
        <EmptyState icon={<Workflow className="h-5 w-5" />} title="No workflow runs yet" description="Workflow runs appear here when applications are submitted, resumes are uploaded or recruiters trigger actions." />
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>Workflow</Th>
              <Th>Trigger</Th>
              <Th>Status</Th>
              <Th>Current step</Th>
              <Th>Started</Th>
              <Th className="text-right">Retries</Th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((wf) => (
              <tr key={wf.id} className="hover:bg-muted/30">
                <Td>
                  <Link href={`/automations/${wf.id}`} className="font-medium hover:underline">{stageLabel(wf.workflowType)}</Link>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{wf.id}</p>
                </Td>
                <Td className="text-muted-foreground">{wf.triggerType.replace(/[._]/g, " ")}</Td>
                <Td><Badge className={statusBadgeClass(wf.status)}>{wf.status.replace(/_/g, " ")}</Badge></Td>
                <Td>{wf.currentStep ?? "—"}</Td>
                <Td className="whitespace-nowrap text-muted-foreground">{formatDateTime(wf.startedAt ?? wf.createdAt)}</Td>
                <Td className="text-right tabular-nums">{wf.retryCount}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} workflow run(s).</p>
    </>
  );
}
