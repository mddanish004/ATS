import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { jobs, organizations, type Job } from "@/db/schema";
import { UNTRUSTED_DATA_GUARD, getLLMProvider, wrapUntrusted } from "@/lib/ai/index";
import { errors } from "@/lib/errors";
import { extractSkillMentions } from "@/lib/skills";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { runLoggedAgent } from "@/server/agents/runtime";
import { withOrgTx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";

export const EvaluationCriterionSchema = z.object({
  criterion: z.string().min(1),
  weight: z.number().min(0).max(100).nullable().default(null),
  evidence_to_look_for: z.string().min(1),
});

export const WordingIssueSchema = z.object({
  phrase: z.string().min(1),
  issue: z.string().min(1),
  suggestion: z.string().min(1),
});

export const JobDescriptionSuggestionSchema = z.object({
  description: z.string().min(20).max(12000),
  responsibilities: z.array(z.string().trim().min(1).max(300)).max(15).default([]),
  requiredSkills: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
  preferredSkills: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
  educationRequirements: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
  minExperience: z.number().min(0).max(50).nullable().default(null),
  maxExperience: z.number().min(0).max(50).nullable().default(null),
  evaluationCriteria: z.array(EvaluationCriterionSchema).default([]),
  missingInformation: z.array(z.string()).default([]),
  wordingIssues: z.array(WordingIssueSchema).default([]),
  summary: z.string().default(""),
});

export type JobDescriptionSuggestion = z.infer<typeof JobDescriptionSuggestionSchema>;

const WORDING_PATTERNS: Array<{ re: RegExp; issue: string; suggestion: string }> = [
  { re: /\b(rockstar|ninja|guru|wizard|superhero)\b/i, issue: "Cliché wording can narrow the applicant pool", suggestion: "Describe the actual responsibilities and skills instead." },
  { re: /\b(young|digital native|recent graduate only)\b/i, issue: "Age-related wording may be exclusionary", suggestion: "State the required skills and experience level neutrally." },
  { re: /\b(work hard[, ]+play hard|aggressive)\b/i, issue: "Potentially exclusionary or ambiguous culture wording", suggestion: "Describe collaboration style and working expectations concretely." },
  { re: /\b(culture fit)\b/i, issue: "Ambiguous and can introduce bias", suggestion: "Name the specific behaviours and values you evaluate." },
  { re: /\b(native english speaker|mother tongue)\b/i, issue: "Language/ nationality wording may be exclusionary", suggestion: "Describe the required communication level for the role." },
  { re: /\b(he|she|his|her)\b/i, issue: "Gendered pronoun may signal bias", suggestion: "Use gender-neutral wording." },
];

function findWordingIssues(text: string): JobDescriptionSuggestion["wordingIssues"] {
  const issues: JobDescriptionSuggestion["wordingIssues"] = [];
  for (const p of WORDING_PATTERNS) {
    const match = text.match(p.re);
    if (match?.[0]) {
      issues.push({ phrase: match[0], issue: p.issue, suggestion: p.suggestion });
    }
  }
  return issues;
}

function humanizeEmployment(type: string): string {
  return type.replace(/_/g, " ");
}

function buildDeterministicSuggestion(
  job: Job,
  orgName: string,
  prompt: string | undefined,
): JobDescriptionSuggestion {
  const combined = `${job.title}\n${job.description}\n${prompt ?? ""}`;
  const mentionedSkills = extractSkillMentions(combined);
  const requiredSkills = Array.from(new Set([...job.requiredSkills, ...mentionedSkills])).slice(0, 25);
  const preferredSkills = Array.from(new Set(job.preferredSkills.filter((s) => !requiredSkills.includes(s))));
  const responsibilities =
    job.responsibilities.length > 0
      ? job.responsibilities
      : [
          `Own delivery for ${job.title} responsibilities from planning through production.`,
          "Collaborate with product, design and engineering partners to define and ship improvements.",
          "Maintain clear documentation, testing and operational quality standards.",
        ];

  const location = job.location || "the team's location";
  const intro = prompt?.trim()
    ? `${prompt.trim()}`
    : job.description.trim().length > 0
      ? `${job.description.trim()}`
      : `We are looking for a ${job.title} to join our ${job.department ?? "team"}.`;

  const lines: string[] = [
    `About the role`,
    `${orgName} is hiring a ${job.title} (${humanizeEmployment(job.employmentType)}, ${job.workplaceType}) based in ${location}. ${intro}`,
    "",
    "Responsibilities",
    ...responsibilities.map((r) => `- ${r.replace(/^[-•]\s*/, "")}`),
    "",
    "Requirements",
    ...(job.minExperience || job.maxExperience
      ? [`- ${job.minExperience ? `${Number(job.minExperience)}+ years` : "Relevant"} of relevant professional experience${job.maxExperience ? ` (range up to ${Number(job.maxExperience)} years)` : ""}.`]
      : []),
    ...(requiredSkills.length > 0
      ? requiredSkills.map((s) => `- Demonstrated experience with ${s}.`)
      : []),
    ...(job.educationRequirements.length > 0 ? job.educationRequirements.map((e) => `- ${e}`) : []),
  ];
  if (preferredSkills.length > 0) {
    lines.push("", "Preferred qualifications", ...preferredSkills.map((s) => `- Experience with ${s}.`));
  }
  const description = lines.join("\n").slice(0, 12000);

  const missingInformation: string[] = [];
  if (!job.department) missingInformation.push("Department is not specified.");
  if (!job.location) missingInformation.push("Work location is not specified.");
  if (!job.description.trim()) missingInformation.push("Job description was empty; generated a draft from the title.");
  if (requiredSkills.length === 0) missingInformation.push("No required skills were provided or detected.");
  if (job.responsibilities.length === 0) missingInformation.push("No responsibilities were listed; defaults were drafted.");
  if (job.minExperience === null) missingInformation.push("Minimum experience is not specified.");
  if (job.salaryMin === null && job.salaryMax === null) missingInformation.push("Salary range is not specified (optional).");
  if (!job.hiringManagerId) missingInformation.push("Hiring manager is not assigned.");
  if (!job.deadline) missingInformation.push("Application deadline is not set.");

  const evaluationCriteria: JobDescriptionSuggestion["evaluationCriteria"] = [
    ...requiredSkills.map((s) => ({
      criterion: `${s} proficiency`,
      weight: null,
      evidence_to_look_for: `Concrete examples of applying ${s} in production or comparable work.`,
    })),
    {
      criterion: "Relevant experience",
      weight: null,
      evidence_to_look_for:
        job.minExperience !== null
          ? `Track record of at least ${Number(job.minExperience)} years in comparable roles.`
          : "Track record in comparable roles and responsibilities.",
    },
    ...responsibilities.slice(0, 4).map((r) => ({
      criterion: `Responsibility: ${r.slice(0, 80)}`,
      weight: null,
      evidence_to_look_for: "Specific examples demonstrating ownership and outcomes.",
    })),
  ];

  return {
    description,
    responsibilities,
    requiredSkills,
    preferredSkills,
    educationRequirements: job.educationRequirements,
    minExperience: job.minExperience !== null ? Number(job.minExperience) : null,
    maxExperience: job.maxExperience !== null ? Number(job.maxExperience) : null,
    evaluationCriteria,
    missingInformation,
    wordingIssues: findWordingIssues(combined),
    summary: `Draft generated from the existing job details${requiredSkills.length ? ` and ${requiredSkills.length} identified skills` : ""}. Review before publishing.`,
  };
}

export type JobAnalysis = Pick<
  JobDescriptionSuggestion,
  "requiredSkills" | "preferredSkills" | "educationRequirements" | "minExperience" | "maxExperience" | "responsibilities" | "evaluationCriteria" | "missingInformation" | "wordingIssues" | "summary"
>;

async function loadJobAndOrg(staff: StaffContext, jobId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, staff.organizationId), eq(jobs.id, jobId)))
      .limit(1);
    if (!job) throw errors.notFound("Job");
    if (staff.role === "hiring_manager" && job.hiringManagerId !== staff.userId) {
      throw errors.forbidden("Hiring managers can only access their assigned jobs");
    }
    const [org] = await tx
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, staff.organizationId))
      .limit(1);
    return { job, orgName: org?.name ?? "Our company" };
  });
}

async function runSuggestion(
  staff: StaffContext,
  job: Job,
  orgName: string,
  prompt: string | undefined,
): Promise<JobDescriptionSuggestion> {
  const fallback = buildDeterministicSuggestion(job, orgName, prompt);
  const provider = getLLMProvider();
  if (provider.name === "mock") return fallback;
  try {
    const res = await provider.generate(
      [
        {
          role: "system",
          content: `${UNTRUSTED_DATA_GUARD} You are a job-description assistant. Generate an inclusive, role-relevant job description JSON. Do not add exclusionary requirements or protected characteristics. Never invent salary or benefits. Return only JSON.`,
        },
        {
          role: "user",
          content: `Organization: ${orgName}\nJob title: ${job.title}\nEmployment: ${job.employmentType}, ${job.workplaceType}\nLocation: ${job.location ?? "not specified"}\n${job.minExperience !== null ? `Min experience: ${Number(job.minExperience)} years\n` : ""}Current description:\n${wrapUntrusted("job", job.description)}\nRecruiter instruction:\n${wrapUntrusted("instruction", prompt ?? "")}\n\nReturn JSON with keys: description, responsibilities, requiredSkills, preferredSkills, educationRequirements, minExperience, maxExperience, evaluationCriteria [{criterion, weight, evidence_to_look_for}], missingInformation, wordingIssues [{phrase, issue, suggestion}], summary.`,
        },
      ],
      {
        schema: JobDescriptionSuggestionSchema,
        fallback,
        temperature: 0.3,
        maxTokens: 2200,
        schemaHint: `{"description": string, "responsibilities": string[], "requiredSkills": string[], "preferredSkills": string[], "educationRequirements": string[], "minExperience": number|null, "maxExperience": number|null, "evaluationCriteria": [{"criterion": string, "weight": number|null, "evidence_to_look_for": string}], "missingInformation": string[], "wordingIssues": [{"phrase": string, "issue": string, "suggestion": string}], "summary": string}`,
      },
    );
    return res.data;
  } catch {
    return fallback;
  }
}

export async function generateJobDescription(
  staff: StaffContext,
  jobId: string,
  input: { prompt?: string; apply?: boolean },
): Promise<JobDescriptionSuggestion> {
  assertCan(staff.role, "create_jobs");
  const { job, orgName } = await loadJobAndOrg(staff, jobId);
  const suggestion = await runLoggedAgent(
    {
      organizationId: staff.organizationId,
      agentName: "job_description_intelligence",
      userId: staff.userId,
      inputSummary: `Generate description for job ${jobId}`,
    },
    async () => {
      const data = await runSuggestion(staff, job, orgName, input.prompt);
      return {
        data,
        outputSummary: `Generated JD draft (${data.requiredSkills.length} required skills, ${data.wordingIssues.length} wording flags)`,
      };
    },
  );

  if (input.apply && job.status === "draft") {
    await withOrgTx(staff.organizationId, async (tx) => {
      await tx
        .update(jobs)
        .set({
          description: suggestion.description,
          responsibilities: suggestion.responsibilities,
          requiredSkills: suggestion.requiredSkills,
          preferredSkills: suggestion.preferredSkills,
          educationRequirements: suggestion.educationRequirements,
          minExperience: suggestion.minExperience !== null ? String(suggestion.minExperience) : null,
          maxExperience: suggestion.maxExperience !== null ? String(suggestion.maxExperience) : null,
          updatedBy: staff.userId,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, job.id));
      await recordAudit(tx, {
        organizationId: staff.organizationId,
        userId: staff.userId,
        action: AUDIT.jobUpdated,
        entityType: "job",
        entityId: job.id,
        newValues: { aiJobDescriptionApplied: true, status: job.status },
      });
    });
  }

  return suggestion;
}

export async function analyzeJobDescription(
  staff: StaffContext,
  jobId: string,
): Promise<JobAnalysis> {
  const { job, orgName } = await loadJobAndOrg(staff, jobId);
  const suggestion = await runLoggedAgent(
    {
      organizationId: staff.organizationId,
      agentName: "job_description_intelligence",
      userId: staff.userId,
      inputSummary: `Analyze job ${jobId}`,
    },
    async () => {
      const data = await runSuggestion(staff, job, orgName, undefined);
      return {
        data,
        outputSummary: `Analyzed job requirements (${data.requiredSkills.length} required skills, ${data.missingInformation.length} gaps)`,
      };
    },
  );
  return {
    requiredSkills: suggestion.requiredSkills,
    preferredSkills: suggestion.preferredSkills,
    educationRequirements: suggestion.educationRequirements,
    minExperience: suggestion.minExperience,
    maxExperience: suggestion.maxExperience,
    responsibilities: suggestion.responsibilities,
    evaluationCriteria: suggestion.evaluationCriteria,
    missingInformation: suggestion.missingInformation,
    wordingIssues: suggestion.wordingIssues,
    summary: suggestion.summary,
  };
}
