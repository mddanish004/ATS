import Link from "next/link";
import { CheckSquare } from "lucide-react";
import { ApprovalActions } from "@/components/approval-actions";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import {
  approvalListQuerySchema,
  listApprovals,
} from "@/server/services/approvals-service";
import { formatDateTime, formatRelative, statusBadgeClass } from "@/lib/utils";

export const metadata = { title: "Approval Center" };

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("decide_approvals");
  const raw = await searchParams;
  const parsed = approvalListQuerySchema.safeParse({ status: raw.status ?? "pending", page: raw.page ?? "1", pageSize: "25" });
  const query = parsed.success ? parsed.data : approvalListQuerySchema.parse({});
  const result = await listApprovals(staff, query);
  const tabs = [
    { key: "pending", label: "Pending" },
    { key: "executed", label: "Executed" },
    { key: "rejected", label: "Rejected" },
    { key: "all", label: "All" },
  ];

  return (
    <>
      <PageHeader
        title="Approval Center"
        description="External and consequential actions execute only after a recruiter or administrator approves the exact payload below. Approvals are single-use, time-limited and bound to the payload hash."
      />

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/approvals?status=${t.key}`}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
              query.status === t.key ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:bg-muted"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {result.items.length === 0 ? (
        <EmptyState icon={<CheckSquare className="h-5 w-5" />} title="No approval requests" description="When an agent or workflow drafts a candidate email, stage change, schedule or document share, it appears here for explicit human review." />
      ) : (
        <div className="space-y-4">
          {result.items.map((a) => (
            <Card key={a.id}>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-base">{a.actionType.replace(/_/g, " ")}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Approval <span className="font-mono">{a.id}</span> · Requested by {a.requesterName ?? "automation/agent"} · {formatRelative(a.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className={statusBadgeClass(a.status)}>{a.status}</Badge>
                    {a.workflowId ? (
                      <Link href={`/automations/${a.workflowId}`} className="text-xs font-medium underline">View workflow</Link>
                    ) : null}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
                  <span>Expires {formatDateTime(a.expiresAt)}</span>
                  {a.approverName ? <span>Decided by {a.approverName}</span> : null}
                  {a.approvedAt ? <span>Decided {formatDateTime(a.approvedAt)}</span> : null}
                  {a.executedAt ? <span>Executed {formatDateTime(a.executedAt)}</span> : null}
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Exact proposed payload</p>
                  <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-5 whitespace-pre-wrap break-words">
                    {JSON.stringify(a.actionPayload, null, 2)}
                  </pre>
                </div>

                {a.executionResult ? (
                  <div>
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Execution result</p>
                    <pre className="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs leading-5 whitespace-pre-wrap break-words">
                      {JSON.stringify(a.executionResult, null, 2)}
                    </pre>
                  </div>
                ) : null}

                <ApprovalActions approvalId={a.id} status={a.status} />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Showing {result.items.length} of {result.total} approval request(s).</p>
    </>
  );
}
