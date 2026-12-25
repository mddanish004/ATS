"use client";

import { useState, type FormEvent } from "react";
import { Bot, Loader2 } from "lucide-react";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from "@/components/ui";
import { apiRequest } from "@/lib/utils";

type Insight = {
  summary: string;
  bottlenecks: string[];
  recommendations: string[];
  limitations: string[];
  modelName?: string;
};

export function AnalyticsInsights({
  initial,
  from,
  to,
}: {
  initial: Insight;
  from?: string;
  to?: string;
}) {
  const [question, setQuestion] = useState("");
  const [insight, setInsight] = useState<Insight>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<Insight>("/api/v1/analytics/ai/insights", {
        method: "POST",
        body: { question: question.trim() || undefined, from, to },
      });
      setInsight(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to analyze metrics");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5"><Bot className="h-4 w-4" /> AI analytics</CardTitle>
        <p className="text-xs text-muted-foreground">
          Answers are grounded in deterministic backend metrics and never invent numbers. Small sample sizes are flagged in limitations.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <form onSubmit={ask} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Ask about hiring performance" htmlFor="analytics-question" className="flex-1">
            <Input
              id="analytics-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Which stage has the highest drop-off? Which source performs best?"
            />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
            {busy ? "Analyzing…" : "Analyze"}
          </Button>
        </form>
        <div className="space-y-3 rounded-md border border-border bg-muted/30 p-4 text-sm">
          <p className="leading-6">{insight.summary}</p>
          {insight.bottlenecks.length > 0 ? (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Bottlenecks</p>
              <ul className="mt-1 space-y-1">{insight.bottlenecks.map((b, i) => <li key={i}>• {b}</li>)}</ul>
            </div>
          ) : null}
          {insight.recommendations.length > 0 ? (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recommendations</p>
              <ul className="mt-1 space-y-1">{insight.recommendations.map((r, i) => <li key={i}>• {r}</li>)}</ul>
            </div>
          ) : null}
          {insight.limitations.length > 0 ? (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Limitations</p>
              <ul className="mt-1 space-y-1 text-xs text-muted-foreground">{insight.limitations.map((l, i) => <li key={i}>• {l}</li>)}</ul>
            </div>
          ) : null}
          <p className="text-[11px] text-muted-foreground">Model: {insight.modelName ?? "analytics-v1.0"}</p>
        </div>
      </CardContent>
    </Card>
  );
}
