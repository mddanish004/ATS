import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { applications, interviewFeedback, interviewSummaries, interviews, jobs, users } from "@/db/schema";
import { UNTRUSTED_DATA_GUARD, getLLMProvider, wrapUntrusted } from "@/lib/ai/index";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { runLoggedAgent } from "@/server/agents/runtime";
import { withOrgTx } from "@/server/db";

export const FeedbackSummarySchema = z.object({
  summary: z.string().min(1),
  strengths: z.array(z.string()),
  concerns: z.array(z.string()),
  conflicting_observations: z.array(z.string()),
  follow_up_questions: z.array(z.string()),
});

export type FeedbackSummary = z.infer<typeof FeedbackSummarySchema>;

function deterministicSummary(
  feedback: Array<{
    rating: number | null;
    feedback: string;
    strengths: string[];
    concerns: string[];
    interviewerName: string;
  }>,
  jobTitle: string,
): FeedbackSummary {
  const strengths = Array.from(new Set(feedback.flatMap((f) => f.strengths))).slice(0, 12);
  const concerns = Array.from(new Set(feedback.flatMap((f) => f.concerns))).slice(0, 12);
  const ratings = feedback.map((f) => f.rating).filter((r): r is number => r !== null);
  const avg = ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
  const spread = ratings.length > 1 ? Math.max(...ratings) - Math.min(...ratings) : 0;
  const conflicting: string[] = [];
  if (spread >= 2) {
    conflicting.push(`Interviewers gave noticeably different ratings (range ${Math.min(...ratings)}–${Math.max(...ratings)}); review specific evidence together.`);
  }
  if (strengths.length > 0 && concerns.length > 0) {
    conflicting.push("Both strengths and concerns were recorded; compare the specific evidence for each before deciding next steps.");
  }
  const followUps = concerns.slice(0, 5).map((c) => `Can you share a concrete example related to this concern: ${c.slice(0, 120)}?`);
  const summary = `${feedback.length} feedback submission(s) for the ${jobTitle} interview${avg !== null ? ` (average rating ${avg.toFixed(1)}/5)` : ""}. ${strengths.length} strength theme(s) and ${concerns.length} concern theme(s) were recorded. This summary is evidence for human review and does not recommend a hiring decision.`;

  return {
    summary,
    strengths,
    concerns,
    conflicting_observations: conflicting,
    follow_up_questions: followUps,
  };
}

export async function runFeedbackSummaryAgent(input: {
  organizationId: string;
  interviewId: string;
  userId?: string | null;
  workflowId?: string | null;
}) {
  const { organizationId, interviewId } = input;
  const loaded = await withOrgTx(organizationId, async (tx) => {
    const [interview] = await tx
      .select()
      .from(interviews)
      .where(and(eq(interviews.organizationId, organizationId), eq(interviews.id, interviewId)))
      .limit(1);
    if (!interview) throw errors.notFound("Interview");
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.organizationId, organizationId), eq(applications.id, interview.applicationId)))
      .limit(1);
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, organizationId), eq(jobs.id, app?.jobId ?? "")))
      .limit(1);
    const rows = await tx
      .select({
        rating: interviewFeedback.rating,
        feedback: interviewFeedback.feedback,
        strengths: interviewFeedback.strengths,
        concerns: interviewFeedback.concerns,
        interviewerName: users.fullName,
      })
      .from(interviewFeedback)
      .leftJoin(
        users,
        and(
          eq(users.organizationId, interviewFeedback.organizationId),
          eq(users.id, interviewFeedback.interviewerId),
        ),
      )
      .where(
        and(
          eq(interviewFeedback.organizationId, organizationId),
          eq(interviewFeedback.interviewId, interviewId),
        ),
      )
      .orderBy(desc(interviewFeedback.submittedAt));
    return { interview, job, rows };
  });

  if (loaded.rows.length === 0) throw errors.validation("No interview feedback has been submitted yet");
  const feedback = loaded.rows.map((r) => ({
    rating: r.rating,
    feedback: r.feedback,
    strengths: r.strengths,
    concerns: r.concerns,
    interviewerName: r.interviewerName ?? "Interviewer",
  }));
  const jobTitle = loaded.job?.title ?? "the role";
  const fallback = deterministicSummary(feedback, jobTitle);
  const promptFeedback = feedback.map((f) => ({
    rating: f.rating,
    feedback: f.feedback,
    strengths: f.strengths,
    concerns: f.concerns,
  }));

  const summary = await runLoggedAgent(
    {
      organizationId,
      agentName: "interview_feedback_summary",
      userId: input.userId ?? null,
      workflowId: input.workflowId ?? null,
      inputSummary: `Summarize feedback for interview ${interviewId}`,
    },
    async () => {
      const provider = getLLMProvider();
      if (provider.name === "mock") {
        return {
          data: fallback,
          outputSummary: fallback.summary.slice(0, 400),
          outputData: { ...fallback, interviewId },
          modelName: "feedback-summary-v1.0",
        };
      }
      try {
        const res = await provider.generate(
          [
            {
              role: "system",
              content: `${UNTRUSTED_DATA_GUARD} Summarize interview feedback without deciding whether to hire. Highlight evidence-based strengths, concerns, conflicting observations and follow-up questions. Do not infer protected characteristics. Return JSON.`,
            },
            {
              role: "user",
              content: `Role: ${jobTitle}\n${wrapUntrusted("feedback", JSON.stringify(promptFeedback))}\nReturn JSON {"summary": string, "strengths": string[], "concerns": string[], "conflicting_observations": string[], "follow_up_questions": string[]}.`,
            },
          ],
          {
            schema: FeedbackSummarySchema,
            fallback,
            temperature: 0.2,
            maxTokens: 1200,
            schemaHint: `{"summary": string, "strengths": string[], "concerns": string[], "conflicting_observations": string[], "follow_up_questions": string[]}`,
          },
        );
        return {
          data: res.data,
          outputSummary: res.data.summary.slice(0, 400),
          outputData: { ...res.data, interviewId },
          modelName: res.model,
        };
      } catch {
        return {
          data: fallback,
          outputSummary: fallback.summary.slice(0, 400),
          outputData: { ...fallback, interviewId },
          modelName: "feedback-summary-v1.0",
        };
      }
    },
  );

  const saved = await withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .insert(interviewSummaries)
      .values({
        organizationId,
        interviewId,
        summary: summary.summary,
        strengths: summary.strengths,
        concerns: summary.concerns,
        conflictingObservations: summary.conflicting_observations,
        followUpQuestions: summary.follow_up_questions,
        modelVersion: "feedback-summary-v1.0",
      })
      .returning({ id: interviewSummaries.id, generatedAt: interviewSummaries.generatedAt });
    return row;
  });

  return { summaryId: saved?.id ?? null, ...summary };
}

export async function getLatestInterviewSummary(staff: StaffContext, interviewId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select()
      .from(interviewSummaries)
      .where(
        and(
          eq(interviewSummaries.organizationId, staff.organizationId),
          eq(interviewSummaries.interviewId, interviewId),
        ),
      )
      .orderBy(desc(interviewSummaries.generatedAt))
      .limit(1);
    return row ?? null;
  });
}
