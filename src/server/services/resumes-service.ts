import "server-only";

import crypto from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  candidates,
  jobs,
  resumeDocuments,
  type ResumeDocument,
} from "@/db/schema";
import { errors } from "@/lib/errors";
import {
  MAX_RESUME_BYTES,
  RESUME_EXTENSION,
  detectResumeType,
  getStorageProvider,
  mimeForResumeType,
  resumeTypeFromFilename,
  resumeTypeFromMime,
  type ResumeFileType,
} from "@/lib/storage";
import type { SessionUser } from "@/server/auth/auth";
import type { StaffContext } from "@/server/auth/guards";
import { assertCan } from "@/server/auth/permissions";
import { withContextTx, withOrgTx } from "@/server/db";
import { recordAudit, AUDIT } from "@/server/services/audit";
import { enqueueOutbox, OUTBOX_EVENTS } from "@/server/services/outbox";

export const uploadUrlSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  size: z.coerce.number().int().min(1).max(MAX_RESUME_BYTES),
  mimeType: z.string().trim().max(150).optional(),
  candidateId: z.string().uuid().optional(),
});

export type UploadUrlInput = z.infer<typeof uploadUrlSchema>;

function resolveType(filename: string, mimeType?: string): ResumeFileType {
  const fromName = resumeTypeFromFilename(filename);
  const fromMime = mimeType ? resumeTypeFromMime(mimeType) : null;
  if (fromName && fromMime && fromName !== fromMime) {
    throw errors.unsupportedMediaType("File extension and content type do not match");
  }
  const type = fromName ?? fromMime;
  if (!type) throw errors.unsupportedMediaType("Only PDF and DOCX resumes are accepted");
  return type;
}

function sanitizeFilename(filename: string): string {
  return filename.replace(/[\\/\r\n"]/g, "_").slice(0, 255);
}

function checksumHex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

async function resolveCandidateForCandidateUpload(session: SessionUser, candidateId?: string) {
  const rows = await withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({ id: candidates.id, organizationId: candidates.organizationId, email: candidates.email })
      .from(candidates)
      .where(eq(candidates.authUserId, session.authUserId));
  });
  if (rows.length === 0) throw errors.validation("Create your candidate profile before uploading a resume");
  if (candidateId) {
    const found = rows.find((r) => r.id === candidateId);
    if (!found) throw errors.notFound("Candidate profile");
    return found;
  }
  if (rows.length > 1) throw errors.validation("candidateId is required when you have profiles in multiple organizations");
  return rows[0]!;
}

async function createPendingUpload(
  orgId: string,
  candidateId: string,
  input: UploadUrlInput,
  authUserIdForTx?: string,
): Promise<{ documentId: string; uploadUrl: string; headers: Record<string, string>; expiresAt: Date }> {
  const type = resolveType(input.filename, input.mimeType);
  const ext = RESUME_EXTENSION[type];
  const documentId = crypto.randomUUID();
  const incomingKey = `incoming/${documentId}${ext}`;
  const filename = sanitizeFilename(input.filename);

  await withOrgTx(
    orgId,
    async (tx) => {
      await tx.insert(resumeDocuments).values({
        id: documentId,
        organizationId: orgId,
        candidateId,
        objectKey: incomingKey,
        originalFilename: filename,
        mimeType: mimeForResumeType(type),
        fileSize: input.size,
        parsingStatus: "pending_upload",
      });
    },
    authUserIdForTx ? { authUserId: authUserIdForTx } : undefined,
  );

  const storage = getStorageProvider();
  const presigned = await storage.presignUpload({
    key: incomingKey,
    contentType: mimeForResumeType(type),
    size: input.size,
  });
  return {
    documentId,
    uploadUrl: presigned.url,
    headers: presigned.headers,
    expiresAt: presigned.expiresAt,
  };
}

/** Step 1 of direct-to-storage resume upload for a candidate. */
export async function requestUploadUrlForCandidate(session: SessionUser, input: UploadUrlInput) {
  if (!session.emailVerified) throw errors.emailNotVerified();
  const candidate = await resolveCandidateForCandidateUpload(session, input.candidateId);
  return createPendingUpload(candidate.organizationId, candidate.id, input, session.authUserId);
}

/** Step 1 for staff uploading on behalf of a candidate (admin/recruiter only). */
export async function requestUploadUrlForStaff(staff: StaffContext, input: UploadUrlInput) {
  if (!input.candidateId) throw errors.validation("candidateId is required");
  if (staff.role === "hiring_manager") throw errors.forbidden("Hiring managers cannot upload candidate resumes");
  assertCan(staff.role, "view_candidates");
  const candidate = await withOrgTx(staff.organizationId, async (tx) => {
    const [row] = await tx
      .select({ id: candidates.id, organizationId: candidates.organizationId })
      .from(candidates)
      .where(
        and(
          eq(candidates.organizationId, staff.organizationId),
          eq(candidates.id, input.candidateId as string),
        ),
      )
      .limit(1);
    if (!row) throw errors.notFound("Candidate");
    return row;
  });
  return createPendingUpload(candidate.organizationId, candidate.id, input);
}

type AccessContext =
  | { kind: "candidate"; session: SessionUser }
  | { kind: "staff"; staff: StaffContext };

async function loadDocumentForAccess(ctx: AccessContext, documentId: string) {
  if (ctx.kind === "candidate") {
    const row = await withContextTx({ authUserId: ctx.session.authUserId }, async (tx) => {
      const [doc] = await tx
        .select({
          doc: resumeDocuments,
          organizationId: candidates.organizationId,
          candidateId: candidates.id,
        })
        .from(resumeDocuments)
        .innerJoin(
          candidates,
          and(
            eq(candidates.organizationId, resumeDocuments.organizationId),
            eq(candidates.id, resumeDocuments.candidateId),
          ),
        )
        .where(
          and(
            eq(resumeDocuments.id, documentId),
            eq(candidates.authUserId, ctx.session.authUserId),
          ),
        )
        .limit(1);
      return doc ?? null;
    });
    if (!row) throw errors.notFound("Resume document");
    return row;
  }

  const staff = ctx.staff;
  return withOrgTx(staff.organizationId, async (tx) => {
    const [doc] = await tx
      .select()
      .from(resumeDocuments)
      .where(
        and(
          eq(resumeDocuments.organizationId, staff.organizationId),
          eq(resumeDocuments.id, documentId),
        ),
      )
      .limit(1);
    if (!doc) throw errors.notFound("Resume document");
    if (staff.role === "hiring_manager") {
      const visible = await tx.execute(sql`
        select j.id from jobs j
        join applications a on a.organization_id = j.organization_id and a.job_id = j.id
        where j.organization_id = ${staff.organizationId}
          and j.hiring_manager_id = ${staff.userId}
          and a.candidate_id = ${doc.candidateId}
        limit 1
      `);
      if (visible.rows.length === 0) {
        throw errors.forbidden("Hiring managers can only access documents for their candidates");
      }
    }
    return { doc, organizationId: doc.organizationId, candidateId: doc.candidateId };
  });
}

/**
 * Step 2: copies the uploaded object to its final key, verifies size and file
 * signature on the copy, rejects invalid files (deleting objects), and queues
 * asynchronous parsing via the outbox.
 */
export async function completeResumeUpload(ctx: AccessContext, documentId: string) {
  const { doc, organizationId, candidateId } = await loadDocumentForAccess(ctx, documentId);
  if (doc.parsingStatus !== "pending_upload") {
    return {
      documentId: doc.id,
      candidateId: doc.candidateId,
      status: doc.parsingStatus,
      idempotent: true,
    };
  }

  const expectedType = resolveType(doc.originalFilename, doc.mimeType);
  const ext = RESUME_EXTENSION[expectedType];
  const incomingKey = doc.objectKey;
  const finalKey = `orgs/${organizationId}/candidates/${candidateId}/resumes/${doc.id}${ext}`;
  const storage = getStorageProvider();

  const markRejected = async (message: string, cleanupKeys: string[]) => {
    for (const key of cleanupKeys) {
      await storage.remove(key).catch(() => undefined);
    }
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(resumeDocuments)
        .set({ parsingStatus: "rejected", errorMessage: message.slice(0, 500), updatedAt: new Date() })
        .where(eq(resumeDocuments.id, doc.id));
    });
  };

  try {
    const incomingHead = await storage.head(incomingKey);
    if (!incomingHead) {
      throw errors.validation("Uploaded file was not found. Request a new upload URL.");
    }
    if (incomingHead.size <= 0 || incomingHead.size > MAX_RESUME_BYTES || incomingHead.size !== doc.fileSize) {
      await markRejected("Uploaded file size does not match the declared size", [incomingKey]);
      throw errors.validation("Uploaded file size does not match the declared size");
    }

    await storage.copy(incomingKey, finalKey);

    const finalHead = await storage.head(finalKey);
    if (!finalHead || finalHead.size !== doc.fileSize || finalHead.size > MAX_RESUME_BYTES) {
      await markRejected("Copied file failed size verification", [finalKey, incomingKey]);
      throw errors.validation("Uploaded file failed size verification");
    }

    const bytes = await storage.download(finalKey);
    const detected = detectResumeType(bytes);
    if (detected !== expectedType) {
      await markRejected("File signature does not match PDF/DOCX format", [finalKey, incomingKey]);
      throw errors.unsupportedMediaType("File content is not a valid PDF or DOCX");
    }

    const checksum = checksumHex(bytes);
    await withOrgTx(organizationId, async (tx) => {
      await tx
        .update(resumeDocuments)
        .set({
          objectKey: finalKey,
          checksum,
          parsingStatus: "uploaded",
          errorMessage: null,
          updatedAt: new Date(),
        })
        .where(eq(resumeDocuments.id, doc.id));
      await recordAudit(tx, {
        organizationId,
        userId: ctx.kind === "staff" ? ctx.staff.userId : null,
        actorType: ctx.kind === "staff" ? "user" : "candidate",
        action: AUDIT.resumeUploaded,
        entityType: "resume_document",
        entityId: doc.id,
        newValues: {
          candidateId,
          filename: doc.originalFilename,
          mimeType: doc.mimeType,
          fileSize: doc.fileSize,
        },
      });
      await enqueueOutbox(tx, {
        organizationId,
        eventType: OUTBOX_EVENTS.resumeUploaded,
        entityType: "resume_document",
        entityId: doc.id,
      });
    });

    await storage.remove(incomingKey).catch(() => undefined);
    return {
      documentId: doc.id,
      candidateId: doc.candidateId,
      status: "uploaded" as const,
      idempotent: false,
    };
  } finally {
    // no-op: errors propagate to the route handler after cleanup/marking above
  }
}

export async function listResumesForStaff(staff: StaffContext, candidateId: string) {
  return withOrgTx(staff.organizationId, async (tx) => {
    const [candidate] = await tx
      .select({ id: candidates.id })
      .from(candidates)
      .where(
        and(
          eq(candidates.organizationId, staff.organizationId),
          eq(candidates.id, candidateId),
        ),
      )
      .limit(1);
    if (!candidate) throw errors.notFound("Candidate");
    if (staff.role === "hiring_manager") {
      const visible = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .innerJoin(sql`applications a`, sql`a.organization_id = ${jobs.organizationId} and a.job_id = ${jobs.id}`)
        .where(
          and(
            eq(jobs.organizationId, staff.organizationId),
            eq(jobs.hiringManagerId, staff.userId),
            sql`a.candidate_id = ${candidateId}`,
          ),
        )
        .limit(1);
      if (visible.length === 0) throw errors.forbidden("Hiring managers can only access documents for their candidates");
    }
    return tx
      .select({
        id: resumeDocuments.id,
        originalFilename: resumeDocuments.originalFilename,
        mimeType: resumeDocuments.mimeType,
        fileSize: resumeDocuments.fileSize,
        parsingStatus: resumeDocuments.parsingStatus,
        parserVersion: resumeDocuments.parserVersion,
        errorMessage: resumeDocuments.errorMessage,
        createdAt: resumeDocuments.createdAt,
      })
      .from(resumeDocuments)
      .where(
        and(
          eq(resumeDocuments.organizationId, staff.organizationId),
          eq(resumeDocuments.candidateId, candidateId),
        ),
      )
      .orderBy(desc(resumeDocuments.createdAt));
  });
}

export async function getResumeDownloadUrlForStaff(
  staff: StaffContext,
  candidateId: string,
  documentId: string,
) {
  const row = await loadDocumentForAccess({ kind: "staff", staff }, documentId);
  if (row.candidateId !== candidateId) throw errors.notFound("Resume document");
  return issueDownloadUrl(row.doc, row.organizationId, staff.userId);
}

export async function getResumeDownloadUrlForCandidate(session: SessionUser, documentId: string) {
  const row = await loadDocumentForAccess({ kind: "candidate", session }, documentId);
  return issueDownloadUrl(row.doc, row.organizationId, null);
}

async function issueDownloadUrl(doc: ResumeDocument, organizationId: string, staffUserId: string | null) {
  if (doc.parsingStatus === "pending_upload" || doc.parsingStatus === "rejected") {
    throw errors.notFound("Resume file");
  }
  const type = resumeTypeFromMime(doc.mimeType) ?? resumeTypeFromFilename(doc.originalFilename) ?? "pdf";
  const storage = getStorageProvider();
  const presigned = await storage.presignDownload({
    key: doc.objectKey,
    filename: doc.originalFilename,
    contentType: mimeForResumeType(type),
  });
  await withOrgTx(organizationId, async (tx) => {
    await recordAudit(tx, {
      organizationId,
      userId: staffUserId,
      actorType: staffUserId ? "user" : "candidate",
      action: "resume.download_url_issued",
      entityType: "resume_document",
      entityId: doc.id,
      newValues: { expiresAt: presigned.expiresAt.toISOString() },
    });
  });
  return {
    url: presigned.url,
    expiresAt: presigned.expiresAt,
    filename: doc.originalFilename,
    mimeType: doc.mimeType,
  };
}

export async function listResumesForCandidateSelf(session: SessionUser) {
  return withContextTx({ authUserId: session.authUserId }, async (tx) => {
    return tx
      .select({
        id: resumeDocuments.id,
        candidateId: resumeDocuments.candidateId,
        originalFilename: resumeDocuments.originalFilename,
        parsingStatus: resumeDocuments.parsingStatus,
        parserVersion: resumeDocuments.parserVersion,
        createdAt: resumeDocuments.createdAt,
      })
      .from(resumeDocuments)
      .orderBy(desc(resumeDocuments.createdAt));
  });
}
