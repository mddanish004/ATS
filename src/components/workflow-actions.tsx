"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, RefreshCw } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

export function WorkflowActions({ workflowId, status }: { workflowId: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const canCancel = ["pending", "running", "waiting_approval", "retry_scheduled"].includes(status);
  const canRetry = ["failed", "retry_scheduled"].includes(status);

  async function run(action: "cancel" | "retry") {
    setBusy(action);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/v1/workflows/${workflowId}/${action}`, { method: "POST", body: {} });
      setMessage(action === "cancel" ? "Workflow cancelled." : "Workflow restarted.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {message ? <Alert variant="success">{message}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {canRetry ? (
          <Button size="sm" variant="primary" onClick={() => run("retry")} disabled={busy !== null}>
            <RefreshCw className="h-3.5 w-3.5" /> {busy === "retry" ? "Retrying…" : "Retry workflow"}
          </Button>
        ) : null}
        {canCancel ? (
          <Button size="sm" variant="outline" onClick={() => run("cancel")} disabled={busy !== null}>
            <Ban className="h-3.5 w-3.5" /> {busy === "cancel" ? "Cancelling…" : "Cancel workflow"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
