"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

export function ApprovalActions({ approvalId, status }: { approvalId: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (status !== "pending") return null;

  async function decide(decision: "approve" | "reject") {
    let reason: string | undefined;
    if (decision === "reject") {
      const answer = window.prompt("Reason for rejecting (optional):");
      if (answer === null) return;
      reason = answer.trim() || undefined;
    }
    setBusy(decision);
    setError(null);
    setMessage(null);
    try {
      const result = await apiRequest<{ executed: boolean; pendingExecution?: boolean; approval: { status: string } }>(
        `/api/v1/approvals/${approvalId}/${decision}`,
        { method: "POST", body: reason ? { reason } : {} },
      );
      setMessage(
        decision === "reject"
          ? "Rejected. The action will not execute."
          : result.pendingExecution
            ? "Approved. The waiting workflow is resuming execution."
            : "Approved and executed.",
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to record decision");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={() => decide("approve")} disabled={busy !== null}>
          <Check className="h-3.5 w-3.5" /> {busy === "approve" ? "Approving…" : "Approve & execute"}
        </Button>
        <Button variant="outline" size="sm" onClick={() => decide("reject")} disabled={busy !== null}>
          <X className="h-3.5 w-3.5" /> {busy === "reject" ? "Rejecting…" : "Reject"}
        </Button>
      </div>
    </div>
  );
}
