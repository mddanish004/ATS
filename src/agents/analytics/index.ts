import "server-only";

import { z } from "zod";
import { UNTRUSTED_DATA_GUARD, getLLMProvider } from "@/lib/ai/index";
import { runLoggedAgent } from "@/server/agents/runtime";

export const AnalyticsInsightSchema = z.object({
  summary: z.string().min(1),
  bottlenecks: z.array(z.string()).default([]),
  recommendations: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
});

export type AnalyticsInsight = z.infer<typeof AnalyticsInsightSchema>;

export type MetricsBundle = {
  range: { from: string | null; to: string | null };
  overview: Record<string, unknown>;
  funnel: Array<{ stage: string; entered: number; conversionFromPrevious: number | null; dropOffFromPrevious: number | null }>;
  timeToHire: Record<string, unknown>;
  sourcePerformance: Array<Record<string, unknown>>;
  pipeline: { byStage: Array<{ stage: string; count: number }>; byJob: Array<Record<string, unknown>> };
  trends: Array<{ week: string; applications: number; hires: number }>;
};

export function deterministicInsight(metrics: MetricsBundle): AnalyticsInsight {
  const funnel = metrics.funnel;
  const weakest = [...funnel]
    .filter((f) => f.conversionFromPrevious !== null)
    .sort((a, b) => (a.conversionFromPrevious ?? 0) - (b.conversionFromPrevious ?? 0))[0];
  const topSource = [...metrics.sourcePerformance].sort(
    (a, b) => Number(b.hireRate ?? 0) - Number(a.hireRate ?? 0),
  )[0];
  const overview = metrics.overview as {
    totalApplications?: number;
    hires?: number;
    avgTimeToHireDays?: number | null;
  };
  const bottlenecks: string[] = [];
  if (weakest) {
    bottlenecks.push(
      `Lowest stage conversion: ${weakest.stage} (${(weakest.conversionFromPrevious ?? 0).toFixed(1)}% from the previous stage).`,
    );
  }
  if (overview.avgTimeToHireDays !== null && overview.avgTimeToHireDays !== undefined) {
    bottlenecks.push(`Average time to hire is ${Number(overview.avgTimeToHireDays).toFixed(1)} days; review delays in interview and offer stages.`);
  }
  const recommendations = [
    "Review the lowest-conversion stage with the recruiters owning those applications before changing the process.",
    "Verify that every open role has an assigned hiring manager and a defined application deadline.",
    "Use human review and structured interviews for decisions; use matching scores only as supporting evidence.",
  ];
  if (topSource && Number(topSource.total ?? 0) > 0) {
    recommendations.push(
      `Source with the highest hire rate is ${String(topSource.source)} (${Number(topSource.hires ?? 0)} hire(s) from ${Number(topSource.total ?? 0)} application(s)).`,
    );
  }
  return {
    summary: `${overview.totalApplications ?? 0} application(s) and ${overview.hires ?? 0} hire(s) in the selected period. ${weakest ? `The lowest-conversion step is ${weakest.stage}.` : "Not enough funnel history to identify a drop-off yet."}`,
    bottlenecks,
    recommendations,
    limitations: [
      "Metrics are computed from stored ATS records in UTC; date ranges use application submission time unless stated otherwise.",
      "Small sample sizes can make rates unstable; do not treat differences as statistically significant without analysis.",
    ],
  };
}

export async function runAnalyticsInsightAgent(input: {
  organizationId: string;
  userId?: string | null;
  question?: string;
  metrics: MetricsBundle;
}): Promise<AnalyticsInsight & { modelName: string }> {
  const fallback = deterministicInsight(input.metrics);
  return runLoggedAgent(
    {
      organizationId: input.organizationId,
      agentName: "recruitment_analytics",
      userId: input.userId ?? null,
      inputSummary: `Recruitment analytics question: ${(input.question ?? "overview").slice(0, 120)}`,
    },
    async () => {
      const provider = getLLMProvider();
      if (provider.name === "mock") {
        return {
          data: { ...fallback, modelName: "analytics-v1.0" },
          outputSummary: fallback.summary.slice(0, 400),
          outputData: fallback as unknown as Record<string, unknown>,
          modelName: "analytics-v1.0",
        };
      }
      try {
        const res = await provider.generate(
          [
            {
              role: "system",
              content: `${UNTRUSTED_DATA_GUARD} You are a recruitment analytics assistant. Use ONLY the deterministic metrics provided. Never invent numbers. Explain trends, bottlenecks and limitations in plain language. Do not make hiring decisions. Return JSON {"summary": string, "bottlenecks": string[], "recommendations": string[], "limitations": string[]}.`,
            },
            {
              role: "user",
              content: `Question: ${input.question ?? "Summarize recruitment performance and bottlenecks."}\nMetrics JSON:\n${JSON.stringify(input.metrics)}`,
            },
          ],
          {
            schema: AnalyticsInsightSchema,
            fallback,
            temperature: 0.2,
            maxTokens: 1200,
            schemaHint: `{"summary": string, "bottlenecks": string[], "recommendations": string[], "limitations": string[]}`,
          },
        );
        return {
          data: { ...res.data, modelName: res.model },
          outputSummary: res.data.summary.slice(0, 400),
          outputData: res.data as unknown as Record<string, unknown>,
          modelName: res.model,
        };
      } catch {
        return {
          data: { ...fallback, modelName: "analytics-v1.0" },
          outputSummary: fallback.summary.slice(0, 400),
          outputData: fallback as unknown as Record<string, unknown>,
          modelName: "analytics-v1.0",
        };
      }
    },
  );
}
