import { apiRequest } from "@/lib/utils";

export type UploadComplete = {
  documentId: string;
  candidateId: string;
  status: string;
};

const MAX_BYTES = 10 * 1024 * 1024;

export async function uploadResumeForCandidate(candidateId: string, file: File): Promise<UploadComplete> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
    throw new Error("Only PDF and DOCX resumes are accepted.");
  }
  if (file.size <= 0) throw new Error("The selected file is empty.");
  if (file.size > MAX_BYTES) throw new Error("Resumes must be 10 MB or smaller.");

  const presign = await apiRequest<{
    documentId: string;
    uploadUrl: string;
    headers: Record<string, string>;
    expiresAt: string;
  }>("/api/v1/resumes/upload-url", {
    method: "POST",
    body: {
      filename: file.name,
      size: file.size,
      mimeType: file.type || undefined,
      candidateId,
    },
  });

  // Direct upload to storage (R2 in production, signed local endpoint in dev).
  const put = await fetch(presign.uploadUrl, {
    method: "PUT",
    headers: presign.headers,
    body: file,
  });
  if (!put.ok) {
    let message = `Upload failed (${put.status})`;
    try {
      const json = (await put.json()) as { error?: string };
      if (json?.error) message = json.error;
    } catch {
      // keep default
    }
    throw new Error(message);
  }

  const completed = await apiRequest<UploadComplete>(`/api/v1/resumes/${presign.documentId}/complete`, {
    method: "POST",
  });
  return completed;
}
