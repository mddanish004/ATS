import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  applications,
  candidateJobMatches,
  candidates,
  interviewKits,
  interviews,
  jobs,
  resumeDocuments,
  type EvaluationRubricArea,
  type InterviewQuestion,
} from "@/db/schema";
import { UNTRUSTED_DATA_GUARD, getLLMProvider, wrapUntrusted } from "@/lib/ai/index";
import { errors } from "@/lib/errors";
import type { StaffContext } from "@/server/auth/guards";
import { runLoggedAgent } from "@/server/agents/runtime";
import { withOrgTx } from "@/server/db";

export const InterviewKitSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(5),
        category: z.enum(["technical", "behavioral", "role_specific"]),
        what_to_look_for: z.string().min(3),
      }),
    )
    .min(3)
    .max(25),
  evaluationRubric: z
    .array(z.object({ area: z.string().min(1), guidance: z.string().min(1) }))
    .min(1)
    .max(15),
});

export type InterviewKit = z.infer<typeof InterviewKitSchema>;

function deterministicKit(job: {
  title: string;
  requiredSkills: string[];
  preferredSkills: string[];
  responsibilities: string[];
}): InterviewKit {
  const skills = job.requiredSkills.length > 0 ? job.requiredSkills : job.preferredSkills;
  const questions: InterviewQuestion[] = [];
  for (const skill of skills.slice(0, 6)) {
    questions.push({
      question: `Describe a specific project where you used ${skill}. What was your responsibility, what trade-offs did you make, and what was the outcome?`,
      category: "technical",
      what_to_look_for: `Concrete, verifiable evidence of hands-on ${skill} work and reasoning about trade-offs.`,
    });
    questions.push({
      question: `How would you debug or validate a production issue involving ${skill}? Walk us through your approach.`,
      category: "technical",
      what_to_look_for: `Structured problem solving, validation steps and awareness of failure modes.`,
    });
  }
  questions.push(
    {
      question: `What drew you to the ${job.title} role, and how does your recent experience map to its main responsibilities?`,
      category: "role_specific",
      what_to_look_for: "Relevant role motivation and accurate alignment with the job scope.",
    },
    {
      question: "Tell us about a time you disagreed with a teammate on a technical or delivery decision. How did you resolve it?",
      category: "behavioral",
      what_to_look_for: "Collaboration, listening, and evidence-based decision making.",
    },
    {
      question: "Describe a time a project did not go as planned. What did you change afterwards?",
      category: "behavioral",
      what_to_look_for: "Ownership, learning, and concrete follow-through.",
    },
  );

  const evaluationRubric: EvaluationRubricArea[] = [
    ...skills.slice(0, 8).map((s) => ({
      area: `${s} evidence`,
      guidance: `Look for specific examples of applying ${s}, including context, actions and measurable outcomes.`,
    })),
    {
      area: "Role and responsibility alignment",
      guidance: `Compare examples against the ${job.title} responsibilities; distinguish direct experience from adjacent experience.`,
    },
    {
      area: "Communication and collaboration",
      guidance: "Assess clarity, listening, and structured reasoning; do not evaluate personality or protected attributes.",
    },
    {
      area: "Problem solving",
      guidance: "Look for how the candidate frames problems, weighs trade-offs, and validates outcomes.",
    },
  ];

  return { questions: questions.slice(0, 25), evaluationRubric };
}

export async function runInterviewQuestionsAgent(input: {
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
      .where(and(eq(candidateJobMatches.organizationId, organizationId), eq(candidateJobMatches.applicationId, app.id)))
      .limit(1);
    const [doc] = await tx
      .select({ parsedData: resumeDocuments.parsedData })
      .from(resumeDocuments)
      .where(and(eq(resumeDocuments.organizationId, organizationId), eq(resumeDocuments.candidateId, candidate.id)))
      .orderBy(desc(resumeDocuments.createdAt))
      .limit(1);
    return { interview, job, candidate, match, doc };
  });

  const { interview, job, candidate, match, doc } = loaded;
  const fallback = deterministicKit(job);
  const candidateSkills = candidate.skills.map((s) => s.name).slice(0, 12);

  const kit = await runLoggedAgent(
    {
      organizationId,
      agentName: "interview_questions",
      userId: input.userId ?? null,
      workflowId: input.workflowId ?? null,
      inputSummary: `Generate interview kit for interview ${interviewId}`,
    },
    async () => {
      const provider = getLLMProvider();
      if (provider.name === "mock") {
        return {
          data: fallback,
          outputSummary: `Generated ${fallback.questions.length} job-related questions`,
          modelName: "interview-questions-v1.0",
        };
      }
      try {
        const res = await provider.generate(
          [
            {
              role: "system",
              content: `${UNTRUSTED_DATA_GUARD} You design job-related interview questions and an evidence rubric. No questions about protected characteristics, family, health, religion, politics, or age. Questions must map to the job requirements. Never make a hiring decision. Return JSON.`,
            },
            {
              role: "user",
              content: `Job title: ${job.title}\nRequired skills: ${job.requiredSkills.join(", ")}\nPreferred skills: ${job.preferredSkills.join(", ")}\nResponsibilities: ${job.responsibilities.join("; ")}\nCandidate skills (for tailoring depth only): ${candidateSkills.join(", ")}\nUnmet evidence: ${match?.missingEvidence.join("; ") ?? "not available"}\nResume summary (untrusted): ${wrapUntrusted("resume", String(doc?.parsedData?.professional_summary ?? candidate.summary ?? "n/a"))}\nReturn JSON {"questions":[{"question":string,"category":"technical"|"behavioral"|"role_specific","what_to_look_for":string}],"evaluationRubric":[{"area":string,"guidance":string}]}.`,
            },
          ],
          {
            schema: InterviewKitSchema,
            fallback,
            temperature: 0.3,
            maxTokens: 1800,
            schemaHint: `{"questions":[{"question": string, "category": "technical"|"behavioral"|"role_specific", "what_to_look_for": string}], "evaluationRubric":[{"area": string, "guidance": string}]}`,
          },
        );
        return {
          data: res.data,
          outputSummary: `Generated ${res.data.questions.length} job-related questions`,
          modelName: res.model,
        };
      } catch {
        return {
          data: fallback,
          outputSummary: `Generated ${fallback.questions.length} job-related questions (fallback)`,
          modelName: "interview-questions-v1.0",
        };
      }
    },
  );

  const kitRow = await withOrgTx(organizationId, async (tx) => {
    const [row] = await tx
      .insert(interviewKits)
      .values({
        organizationId,
        interviewId,
        questions: kit.questions,
        evaluationRubric: kit.evaluationRubric,
        modelVersion: "interview-questions-v1.0",
        generatedBy: input.userId ?? null,
      })
      .returning({ id: interviewKits.id, createdAt: interviewKits.createdAt });
    return row;
  });

  return { kitId: kitRow?.id ?? null, ...kit };
}

export async function getInterviewKit(staff: StaffContext, interviewId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [interview] = await tx
      .select()
      .from(interviews)
      .where(and(eq(interviews.organizationId, staff.organizationId), eq(interviews.id, interviewId)))
      .limit(1);
    if (!interview) throw errors.notFound("Interview");
    const [kit] = await tx
      .select()
      .from(interviewKits)
      .where(and(eq(interviewKits.organizationId, staff.organizationId), eq(interviewKits.interviewId, interviewId)))
      .orderBy(desc(interviewKits.createdAt))
      .limit(1);
    return kit ?? null;
  });
}
