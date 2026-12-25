import "server-only";

export type PresignedUpload = {
  url: string;
  headers: Record<string, string>;
  expiresAt: Date;
};

export type PresignedDownload = {
  url: string;
  expiresAt: Date;
};

export type StoredObjectInfo = {
  size: number;
  contentType?: string;
};

export interface StorageProvider {
  readonly name: string;
  presignUpload(input: { key: string; contentType: string; size: number }): Promise<PresignedUpload>;
  presignDownload(input: { key: string; filename: string; contentType: string }): Promise<PresignedDownload>;
  copy(sourceKey: string, destinationKey: string): Promise<void>;
  remove(key: string): Promise<void>;
  head(key: string): Promise<StoredObjectInfo | null>;
  download(key: string): Promise<Uint8Array>;
  upload(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
export const UPLOAD_URL_TTL_SECONDS = 300;
export const DOWNLOAD_URL_TTL_SECONDS = 120;

export const RESUME_MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export type ResumeFileType = keyof typeof RESUME_MIME;

export const RESUME_EXTENSION: Record<ResumeFileType, string> = {
  pdf: ".pdf",
  docx: ".docx",
};

export function mimeForResumeType(type: ResumeFileType): string {
  return RESUME_MIME[type];
}

export function resumeTypeFromMime(mime: string): ResumeFileType | null {
  const lower = mime.toLowerCase().split(";")[0]?.trim();
  if (lower === RESUME_MIME.pdf) return "pdf";
  if (lower === RESUME_MIME.docx) return "docx";
  return null;
}

export function resumeTypeFromFilename(filename: string): ResumeFileType | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".docx")) return "docx";
  return null;
}

/** Sniffs magic bytes. PDF and DOCX only; everything else is rejected. */
export function detectResumeType(bytes: Uint8Array): ResumeFileType | null {
  if (bytes.length < 5) return null;
  const startsWith = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (bytes.length >= 8 && startsWith([0x50, 0x4b, 0x03, 0x04])) {
    const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 131072))).toString("latin1");
    if (head.includes("word/") && head.includes("[Content_Types].xml")) return "docx";
  }
  return null;
}

export function isSafeObjectKey(key: string): boolean {
  if (!key || key.length > 512) return false;
  if (key.startsWith("/") || key.endsWith("/")) return false;
  if (key.includes("\\") || key.includes("\0")) return false;
  return key.split("/").every((seg) => seg.length > 0 && seg !== "." && seg !== ".." && /^[A-Za-z0-9._-]+$/.test(seg));
}

