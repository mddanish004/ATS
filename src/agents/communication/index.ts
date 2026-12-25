import "server-only";

import { UNTRUSTED_DATA_GUARD, getLLMProvider } from "@/lib/ai/index";
import { buildDeterministicEmail, DraftEmailSchema, type EmailDraftInput, type DraftEmail } from "@/agents/communication/templates";

/**
 * Generates a candidate email draft. External sending always requires human
 * approval (enforced by approvals-service); this function only drafts content.
 */
export async function draftCandidateEmail(input: EmailDraftInput): Promise<{ draft: DraftEmail; modelName: string }> {
  const fallback = buildDeterministicEmail(input);
  const provider = getLLMProvider();
  if (provider.name === "mock") return { draft: fallback, modelName: "template-v1" };
  try {
    const res = await provider.generate(
      [
        {
          role: "system",
          content: `${UNTRUSTED_DATA_GUARD} You write concise, professional recruiting emails. Do not invent compensation, guarantees, or legal terms. Do not include discriminatory or protected-characteristic questions. Return JSON {"subject": string, "body": string}.`,
        },
        {
          role: "user",
          content: `Organization: ${input.organizationName}\nCandidate first name: ${input.candidateName.split(" ")[0]}\nRole: ${input.jobTitle}\nPurpose: ${input.purpose}\n${input.interview ? `Interview: ${JSON.stringify(input.interview)}\n` : ""}${input.customInstruction ? `Recruiter instructions: ${input.customInstruction}\n` : ""}Base template to improve:\n${fallback.subject}\n${fallback.body}`,
        },
      ],
      {
        schema: DraftEmailSchema,
        fallback,
        temperature: 0.3,
        maxTokens: 900,
        schemaHint: `{"subject": string, "body": string}`,
      },
    );
    return { draft: res.data, modelName: res.model };
  } catch {
    return { draft: fallback, modelName: "template-v1" };
  }
}
