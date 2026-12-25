"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

export function WithdrawApplicationButton({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function withdraw() {
    if (!window.confirm("Withdraw this application? The recruiter will see it as withdrawn.")) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/v1/applications/${applicationId}/withdraw`, { method: "POST", body: {} });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to withdraw");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="outline" onClick={withdraw} disabled={busy}>
        {busy ? "Withdrawing…" : "Withdraw"}
      </Button>
      {error ? <span className="max-w-[180px] text-right text-[11px] text-destructive">{error}</span> : null}
    </div>
  );
}
