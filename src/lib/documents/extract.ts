import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import type { ResumeFileType } from "@/lib/storage/types";

export const PDF_PARSER_VERSION = "unpdf@1.3.0";
export const DOCX_PARSER_VERSION = "mammoth@1.13.1";

export type ExtractionResult = {
  text: string;
  parserVersion: string;
  unreadable: boolean;
};

export function normalizeExtractedText(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Deterministic text extraction for PDF (unpdf) and DOCX (mammoth).
 * Image-only PDFs produce no text and are reported as unreadable (no OCR in MVP).
 */
export async function extractResumeText(
  bytes: Uint8Array,
  type: ResumeFileType,
): Promise<ExtractionResult> {
  if (type === "pdf") {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const { text } = await extractText(pdf, { mergePages: true });
      const normalized = normalizeExtractedText(Array.isArray(text) ? text.join("\n") : text);
      return {
        text: normalized,
        parserVersion: PDF_PARSER_VERSION,
        unreadable: normalized.replace(/\s/g, "").length < 40,
      };
    } catch (err) {
      throw new Error(`PDF could not be opened: ${err instanceof Error ? err.message : "invalid file"}`);
    }
  }

  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    const normalized = normalizeExtractedText(result.value ?? "");
    return {
      text: normalized,
      parserVersion: DOCX_PARSER_VERSION,
      unreadable: normalized.replace(/\s/g, "").length < 40,
    };
  } catch (err) {
    throw new Error(`DOCX could not be opened: ${err instanceof Error ? err.message : "invalid file"}`);
  }
}
