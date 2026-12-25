import "server-only";

import { and, eq } from "drizzle-orm";
import {
  candidateEducation,
  candidateExperiences,
  candidateSkills,
  candidates,
  documentEmbeddings,
  resumeDocuments,
  type ParsedResumeData,
} from "@/db/schema";
import { chunkText, getEmbeddingProvider } from "@/lib/ai/embeddings";
import { UNTRUSTED_DATA_GUARD, getLLMProvider, wrapUntrusted } from "@/lib/ai/index";
import { extractResumeText } from "@/lib/documents/extract";
import { errors } from "@/lib/errors";
import { resumeTypeFromMime, getStorageProvider } from "@/lib/storage";
import { runLoggedAgent } from "@/server/agents/runtime";
import { withOrgTx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { parseResumeHeuristically } from "@/agents/resume-parsing/heuristics";
import { ParsedResumeSchema } from "@/agents/resume-parsing/schema";

export type ResumeParsingResult = {
  documentId: string;
  candidateId: string;
  status: "parsed" | "unreadable" | "failed";
  skills: number;
};

const SCHEMA_HINT = `{
  "full_name": string|null, "email": string|null, "phone": string|null, "location": string|null,
  "professional_summary": string|null, "total_experience_years": number|null,
  "skills": [{"name": string, "evidence": string, "confidence": number}],
  "work_experience": [{"company": string, "job_title": string, "start_date": "YYYY-MM"|null, "end_date": "YYYY-MM"|null, "description": string|null}],
  "education": [{"institution": string, "degree": string|null, "field_of_study": string|null, "start_date": string|null, "end_date": string|null}],
  "certifications": [{"name": string, "issuer": string|null, "year": string|null}],
  "projects": [{"name": string, "description": string|null}],
  "links": [{"label": string|null, "url": string}]
}`;

async function parseWithProvider(text: string): Promise<{ parsed: ParsedResumeData; modelName: string; usedFallback: boolean }> {
  const heuristic = parseResumeHeuristically(text);
  const provider = getLLMProvider();
  if (provider.name === "mock") {
    return { parsed: heuristic, modelName: "heuristic-fallback", usedFallback: true };
  }
  try {
    const result = await provider.generate(
      [
        {
          role: "system",
          content: `${UNTRUSTED_DATA_GUARD} Extract structured resume information. Never fabricate missing values; use null for unknown fields. Extract skills only with direct textual evidence. Return JSON matching the requested schema.`,
        },
        {
          role: "user",
          content: `${wrapUntrusted("resume", text.slice(0, 24_000))}\n\nExtract the resume data as JSON.`,
        },
      ],
      {
        schema: ParsedResumeSchema,
        fallback: heuristic,
        temperature: 0.1,
        maxTokens: 2400,
        schemaHint: SCHEMA_HINT,
      },
    );
    return { parsed: result.data, modelName: result.model, usedFallback: result.usedFallback };
  } catch (err) {
    console.warn("[resume-parsing] LLM failed, using deterministic extraction:", err instanceof Error ? err.message : "unknown");
    return { parsed: heuristic, modelName: "heuristic-fallback", usedFallback: true };
  }
}

export async function runResumeParsingAgent(input: {
  organizationId: string;
  documentId: string;
  userId?: string | null;
  workflowId?: string | null;
}): Promise<ResumeParsingResult> {
  const { organizationId, documentId } = input;

  const loaded = await withOrgTx(organizationId, async (tx) => {
    const [doc] = await tx
      .select()
      .from(resumeDocuments)
      .where(and(eq(resumeDocuments.organizationId, organizationId), eq(resumeDocuments.id, documentId)))
      .limit(1);
    if (!doc) throw errors.notFound("Resume document");
    const [candidate] = await tx
      .select()
      .from(candidates)
      .where(and(eq(candidates.organizationId, organizationId), eq(candidates.id, doc.candidateId)))
      .limit(1);
    return { doc, candidate: candidate ?? null };
  });

  const { doc, candidate } = loaded;
  if (!candidate) throw errors.notFound("Candidate");

  // Idempotent replay for already-parsed documents.
  if (doc.parsingStatus === "parsed" && doc.parsedData) {
    return {
      documentId,
      candidateId: doc.candidateId,
      status: "parsed",
      skills: doc.parsedData.skills.length,
    };
  }
  if (doc.parsingStatus === "unreadable") {
    return { documentId, candidateId: doc.candidateId, status: "unreadable", skills: 0 };
  }

  const fileType = resumeTypeFromMime(doc.mimeType);
  if (!fileType) {
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(resumeDocuments)
        .set({ parsingStatus: "rejected", errorMessage: "Unsupported mime type", updatedAt: new Date() })
        .where(eq(resumeDocuments.id, documentId));
    });
    return { documentId, candidateId: doc.candidateId, status: "failed", skills: 0 };
  }

  await withOrgTx(organizationId, async (tx) => {
    await tx
      .update(resumeDocuments)
      .set({ parsingStatus: "processing", errorMessage: null, updatedAt: new Date() })
      .where(eq(resumeDocuments.id, documentId));
  });

  try {
    const storage = getStorageProvider();
    const bytes = await storage.download(doc.objectKey);
    const extraction = await extractResumeText(bytes, fileType);

    if (extraction.unreadable) {
      await withOrgTx(organizationId, async (tx) => {
        await tx
          .update(resumeDocuments)
          .set({
            parsingStatus: "unreadable",
            extractedText: extraction.text || null,
            parserVersion: extraction.parserVersion,
            errorMessage: "No selectable text found (image-only or empty document; OCR is not supported)",
            updatedAt: new Date(),
          })
          .where(eq(resumeDocuments.id, documentId));
      });
      return { documentId, candidateId: doc.candidateId, status: "unreadable", skills: 0 };
    }

    const { parsed, modelName, usedFallback } = await runLoggedAgent(
      {
        organizationId,
        agentName: "resume_parsing",
        userId: input.userId ?? null,
        workflowId: input.workflowId ?? null,
        inputSummary: `Parse resume document ${documentId}`,
      },
      async () => {
        const outcome = await parseWithProvider(extraction.text);
        return {
          data: outcome,
          outputSummary: `Extracted ${outcome.parsed.skills.length} skills, ${outcome.parsed.work_experience.length} roles (${outcome.usedFallback ? "fallback" : outcome.modelName})`,
          modelName: outcome.modelName,
        };
      },
    );

    // Generate embeddings outside the transaction (external provider call).
    let embeddings: number[][] = [];
    let embeddingModel: string | null = null;
    try {
      const embeddingProvider = getEmbeddingProvider();
      const chunks = chunkText(extraction.text, 1200).slice(0, 24);
      if (chunks.length > 0) {
        embeddings = await embeddingProvider.embed(chunks);
        embeddingModel = embeddingProvider.name;
      }
    } catch (err) {
      console.warn("[resume-parsing] embedding failed:", err instanceof Error ? err.message : "unknown");
    }
    const chunks = chunkText(extraction.text, 1200).slice(0, 24);

    const result = await withOrgTx(organizationId, async (tx) => {
      const now = new Date();
      const mergedProfile = {
        ...(candidate.profileData ?? {}),
        parsed: {
          certifications: parsed.certifications,
          projects: parsed.projects,
          links: parsed.links,
          extractedEmail: parsed.email,
          modelVersion: modelName,
          embeddingModel,
        },
      };

      await tx
        .update(resumeDocuments)
        .set({
          parsingStatus: "parsed",
          extractedText: extraction.text,
          parsedData: parsed,
          parserVersion: extraction.parserVersion,
          checksum: doc.checksum,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(resumeDocuments.id, documentId));

      await tx
        .update(candidates)
        .set({
          fullName: candidate.fullName || parsed.full_name || "Unknown candidate",
          phone: candidate.phone ?? parsed.phone,
          location: candidate.location ?? parsed.location,
          headline: parsed.work_experience[0]?.job_title ?? candidate.headline,
          summary: parsed.professional_summary ?? candidate.summary,
          totalExperienceYears:
            parsed.total_experience_years !== null
              ? String(parsed.total_experience_years)
              : candidate.totalExperienceYears,
          skills: parsed.skills.map((s) => ({
            name: s.name,
            confidence: s.confidence,
            evidence: s.evidence,
          })),
          profileData: mergedProfile,
          updatedAt: now,
        })
        .where(eq(candidates.id, candidate.id));

      await tx.delete(candidateExperiences).where(eq(candidateExperiences.candidateId, candidate.id));
      if (parsed.work_experience.length > 0) {
        await tx.insert(candidateExperiences).values(
          parsed.work_experience.map((exp) => ({
            organizationId,
            candidateId: candidate.id,
            companyName: exp.company,
            jobTitle: exp.job_title,
            description: exp.description,
            startDate: exp.start_date,
            endDate: exp.end_date,
            isCurrent: !exp.end_date,
          })),
        );
      }

      await tx.delete(candidateEducation).where(eq(candidateEducation.candidateId, candidate.id));
      if (parsed.education.length > 0) {
        await tx.insert(candidateEducation).values(
          parsed.education.map((edu) => ({
            organizationId,
            candidateId: candidate.id,
            institution: edu.institution,
            degree: edu.degree,
            fieldOfStudy: edu.field_of_study,
            startDate: edu.start_date,
            endDate: edu.end_date,
          })),
        );
      }

      await tx.delete(candidateSkills).where(eq(candidateSkills.candidateId, candidate.id));
      if (parsed.skills.length > 0) {
        await tx.insert(candidateSkills).values(
          parsed.skills.map((s) => ({
            organizationId,
            candidateId: candidate.id,
            skillName: s.name,
            normalizedSkill: s.name.toLowerCase().trim(),
            evidence: s.evidence,
            confidence: String(s.confidence),
            sourceDocumentId: documentId,
          })),
        );
      }

      await tx.delete(documentEmbeddings).where(eq(documentEmbeddings.sourceDocumentId, documentId));
      if (embeddings.length === chunks.length && chunks.length > 0 && embeddingModel) {
        await tx.insert(documentEmbeddings).values(
          chunks.map((chunk, idx) => ({
            organizationId,
            candidateId: candidate.id,
            sourceDocumentId: documentId,
            chunkIndex: idx,
            chunkText: chunk,
            embedding: embeddings[idx] ?? [],
            modelName: embeddingModel,
          })),
        );
      }

      await recordAudit(tx, {
        organizationId,
        userId: input.userId ?? null,
        actorType: input.userId ? "user" : "agent",
        action: AUDIT.resumeParsed,
        entityType: "resume_document",
        entityId: documentId,
        newValues: {
          status: "parsed",
          skills: parsed.skills.length,
          experience: parsed.work_experience.length,
          modelVersion: modelName,
          usedFallback,
        },
      });

      return { skills: parsed.skills.length };
    });

    return {
      documentId,
      candidateId: doc.candidateId,
      status: "parsed",
      skills: result.skills,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Resume parsing failed";
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(resumeDocuments)
        .set({ parsingStatus: "failed", errorMessage: message.slice(0, 500), updatedAt: new Date() })
        .where(eq(resumeDocuments.id, documentId));
    });
    return { documentId, candidateId: doc.candidateId, status: "failed", skills: 0 };
  }
}
