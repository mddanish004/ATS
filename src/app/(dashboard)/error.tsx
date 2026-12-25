"use client";

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[dashboard] render error", error.message);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-card px-6 py-16 text-center">
      <AlertTriangle className="h-6 w-6 text-amber-600" />
      <h1 className="mt-3 text-base font-semibold">This page could not be loaded</h1>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        You may not have permission to view this area, or the requested record is no longer available. No actions were executed.
      </p>
      <div className="mt-5 flex gap-2">
        <Button variant="primary" onClick={reset}>Try again</Button>
        <a href="/dashboard" className="inline-flex h-9 items-center rounded-md border border-border px-3.5 text-sm font-medium hover:bg-muted">
          Back to overview
        </a>
      </div>
    </div>
  );
}
