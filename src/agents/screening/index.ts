import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  agentExecutions,
  applications,
  candidateJobMatches,
  candidates,
  jobs,
} from "@/db/schema";
import { UNTRUSTED_DATA_GUARD, getLLMProvider, wrapUntrusted } from "@/lib/ai/index";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { runLoggedAgent } from "@/server/agents/runtime";
import { withOrgTx } from "@/server/db";

export const ScreeningSummarySchema = z.object({
  summary: z.string().min(1),
  relevant_experience: z.array(z.string()),
  skill_evidence: z.array(
    z.object({
      skill: z.string(),
      evidence: z.string(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  questions_for_review: z.array(z.string()),
  concerns_requiring_verification: z.array(z.string()),
  factual_evidence_note: z.string(),
});

export type ScreeningSummary = z.infer<typeof ScreeningSummarySchema>;
export type ScreeningSummaryWithContext = ScreeningSummary & {
  applicationId: string;
  candidateId: string;
  jobId: string;
  modelVersion: string;
};

function deterministicScreen(input: {
  candidateName: string;
  jobTitle: string;
  headline: string | null;
  summary: string | null;
  skills: Array<{ name: string; evidence?: string; confidence?: number }>;
  experiences: Array<{ companyName: string; jobTitle: string; description: string | null }>;
  match: {
    overallScore: string;
    matchedSkills: string[];
    missingEvidence: string[];
    explanations: { evidence: Array<{ requirement: string; resume_evidence: string; assessment: string }>; limitations: string[]; summary: string };
  } | null;
}): ScreeningSummary {
  const exp = input.experiences.slice(0, 4).map((e) => `${e.jobTitle} at ${e.companyName}${e.description ? ` — ${e.description.slice(0, 180)}` : ""}`);
  const skillEvidence = input.skills.slice(0, 20).map((s) => ({
    skill: s.name,
    evidence: s.evidence ?? "Listed in candidate profile",
    confidence: s.confidence ?? 0.75,
  }));
  const matched = input.match?.matchedSkills ?? [];
  const missing = input.match?.missingEvidence ?? [];
  const questions = [
    ...missing.slice(0, 5).map((m) => `Can you provide an example of experience with ${m.split(":")[0]}?`),
    "Which accomplishment in your recent roles best demonstrates ownership of outcomes?",
  ];
  if (!input.match) questions.push("What relevant experience best maps to the requirements of this role?");

  const concerns = [
    ...(input.match?.explanations.limitations ?? []),
    ...(missing.length > 3 ? ["Multiple required skills lack resume evidence; verify during screening."] : []),
  ];
  if (input.experiences.length === 0) concerns.push("No work experience entries were extracted from the resume.");

  const scoreText = input.match ? ` Current stored match score is ${Number(input.match.overallScore).toFixed(1)}/100.` : " No match has been generated yet.";
  const summary = `${input.candidateName} is being reviewed for ${input.jobTitle}. ${matched.length > 0 ? `Resume evidence covers: ${matched.slice(0, 8).join(", ")}.` : "No required skills are clearly evidenced yet."}${missing.length > 0 ? ` Evidence is missing for ${missing.length} listed requirement(s).` : ""}${scoreText}`;

  return {
    summary,
    relevant_experience: exp,
    skill_evidence: skillEvidence,
    questions_for_review: Array.from(new Set(questions)),
    concerns_requiring_verification: Array.from(new Set(concerns)),
    factual_evidence_note:
      "Resume facts above were extracted from the uploaded document. Summary, questions and concerns are AI-assisted interpretations and must be verified by a recruiter.",
  };
}

export async function runScreeningAgent(input: {
  organizationId: string;
  applicationId: string;
  userId?: string | null;
  workflowId?: string | null;
}): Promise<ScreeningSummaryWithContext> {
  const { organizationId, applicationId } = input;
  const loaded = await withOrgTx(organizationId, async (tx) => {
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.organizationId, organizationId), eq(applications.id, applicationId)))
      .limit(1);
    if (!app) throw errors.notFound("Application");
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, organizationId), eq(jobs.id, app.jobId)))
      .limit(1);
    if (!job) throw errors.notFound("Job");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, app.candidateId)))
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    const [match] = await tx
      .select()
      .from(candidateJobMatches)
      .where(
        and(
          eq(candidateJobMatches.organizationId, organizationId),
          eq(candidateJobMatches.applicationId, applicationId),
        ),
      )
      .limit(1);
    const experiences = await tx.execute(
      sql`select company_name, job_title, description from candidate_experiences where organization_id = ${organizationId} and candidate_id = ${candidate.id} order by id limit 8`,
    );
    return { app, job, candidate, match, experiences: experiences.rows as Array<{ company_name: string; job_title: string; description: string | null }> };
  });

  const { job, candidate, match } = loaded;
  const fallback = deterministicScreen({
    candidateName: candidate.fullName,
    jobTitle: job.title,
    headline: candidate.headline,
    summary: candidate.summary,
    skills: candidate.skills.map((s) => ({ name: s.name, evidence: s.evidence, confidence: s.confidence })),
    experiences: loaded.experiences.map((e) => ({ companyName: e.company_name, jobTitle: e.job_title, description: e.description })),
    match: match
      ? {
          overallScore: match.overallScore,
          matchedSkills: match.matchedSkills,
          missingEvidence: match.missingEvidence,
          explanations: {
            evidence: match.explanations.evidence.map((e) => ({ requirement: e.requirement, resume_evidence: e.resume_evidence, assessment: e.assessment })),
            limitations: match.explanations.limitations,
            summary: match.explanations.summary,
          },
        }
      : null,
  });

  const result = await runLoggedAgent(
    {
      organizationId,
      agentName: "candidate_screening",
      userId: input.userId ?? null,
      workflowId: input.workflowId ?? null,
      inputSummary: `Screen application ${applicationId}`,
    },
    async () => {
      const provider = getLLMProvider();
      if (provider.name === "mock") {
        return {
          data: fallback,
          outputSummary: fallback.summary.slice(0, 400),
          outputData: { ...fallback, applicationId, candidateId: candidate.id, jobId: job.id, modelVersion: "screening-v1.0" },
          modelName: "screening-v1.0",
        };
      }
      try {
        const res = await provider.generate(
          [
            {
              role: "system",
              content: `${UNTRUSTED_DATA_GUARD} You are a candidate screening assistant. Summarize only job-related evidence. Do not infer protected characteristics and do not make hiring decisions or recommend rejection. Distinguish factual resume evidence from your interpretation. Return JSON.`,
            },
            {
              role: "user",
              content: `Job: ${job.title}\nCandidate: ${candidate.fullName}\nStored match: ${JSON.stringify(fallback)}\nCandidate skills: ${wrapUntrusted("skills", JSON.stringify(candidate.skills))}\nReturn JSON: {"summary": string, "relevant_experience": string[], "skill_evidence": [{"skill": string, "evidence": string, "confidence": number}], "questions_for_review": string[], "concerns_requiring_verification": string[], "factual_evidence_note": string}`,
            },
          ],
          {
            schema: ScreeningSummarySchema,
            fallback,
            temperature: 0.2,
            maxTokens: 1400,
            schemaHint: `{"summary": string, "relevant_experience": string[], "skill_evidence": [{"skill": string, "evidence": string, "confidence": number}], "questions_for_review": string[], "concerns_requiring_verification": string[], "factual_evidence_note": string}`,
          },
        );
        return {
          data: res.data,
          outputSummary: res.data.summary.slice(0, 400),
          outputData: { ...res.data, applicationId, candidateId: candidate.id, jobId: job.id, modelVersion: res.model },
          modelName: res.model,
        };
      } catch {
        return {
          data: fallback,
          outputSummary: fallback.summary.slice(0, 400),
          outputData: { ...fallback, applicationId, candidateId: candidate.id, jobId: job.id, modelVersion: "screening-v1.0" },
          modelName: "screening-v1.0",
        };
      }
    },
  );

  return {
    ...result,
    applicationId,
    candidateId: candidate.id,
    jobId: job.id,
    modelVersion: "screening-v1.0",
  };
}

export async function getLatestScreeningSummary(
  staff: StaffContext,
  applicationId: string,
): Promise<ScreeningSummary | null> {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select({ outputData: agentExecutions.outputData, status: agentExecutions.status })
      .from(agentExecutions)
      .where(
        and(
          eq(agentExecutions.organizationId, staff.organizationId),
          eq(agentExecutions.agentName, "candidate_screening"),
          eq(agentExecutions.status, "completed"),
          sql`${agentExecutions.outputData}->>'applicationId' = ${applicationId}`,
        ),
      )
      .orderBy(desc(agentExecutions.startedAt))
      .limit(1);
    if (!row?.outputData) return null;
    return row.outputData as unknown as ScreeningSummary;
  });
}
