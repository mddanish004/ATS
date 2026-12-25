import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { verifyLocalStorageSignature } from "@/lib/crypto";
import { LocalStorageProvider } from "@/lib/storage/local";
import { MAX_RESUME_BYTES, isSafeObjectKey } from "@/lib/storage/types";

export const runtime = "nodejs";

type Params = { key: string[] };

function resolveKey(segments: string[]): string | null {
  const key = segments.join("/");
  return isSafeObjectKey(key) ? key : null;
}

export async function PUT(request: Request, ctx: { params: Promise<Params> }) {
  const { key: segments } = await ctx.params;
  const key = resolveKey(segments);
  if (!key) return NextResponse.json({ error: "Invalid object key" }, { status: 400 });
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  if (!verifyLocalStorageSignature("PUT", key, token)) {
    return NextResponse.json({ error: "Invalid or expired upload URL" }, { status: 403 });
  }
  // Upload URLs only ever write to the incoming/ prefix. Final keys are produced
  // by the server-side complete step after validation.
  if (!key.startsWith("incoming/")) {
    return NextResponse.json({ error: "Upload URL cannot write to a final key" }, { status: 403 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_RESUME_BYTES) {
    return NextResponse.json({ error: "File exceeds 10 MB limit" }, { status: 413 });
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_RESUME_BYTES) {
    return NextResponse.json({ error: "File exceeds 10 MB limit" }, { status: 413 });
  }
  if (body.byteLength === 0) {
    return NextResponse.json({ error: "Empty upload" }, { status: 400 });
  }
  const full = LocalStorageProvider.resolvePath(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body);
  return NextResponse.json({ ok: true, key, size: body.byteLength });
}

export async function GET(request: Request, ctx: { params: Promise<Params> }) {
  const { key: segments } = await ctx.params;
  const key = resolveKey(segments);
  if (!key) return NextResponse.json({ error: "Invalid object key" }, { status: 400 });
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  if (!verifyLocalStorageSignature("GET", key, token)) {
    return NextResponse.json({ error: "Invalid or expired download URL" }, { status: 403 });
  }
  try {
    const full = LocalStorageProvider.resolvePath(key);
    const data = await fs.readFile(full);
    const filename = (url.searchParams.get("filename") ?? "document.bin").replace(/["\r\n/\\]/g, "_");
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(data.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Object not found" }, { status: 404 });
  }
}
