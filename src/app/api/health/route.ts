import { NextResponse } from "next/server";
import { getEmbeddingMode, getLlmMode, getStorageMode } from "@/lib/env";
import { getAuth } from "@/server/auth/auth";
import { pingDatabase } from "@/server/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const checks: Record<string, string> = {};
  let status = "ok";

  try {
    await pingDatabase();
    checks.database = "ok";
  } catch {
    checks.database = "error";
    status = "degraded";
  }

  try {
    getAuth();
    checks.auth = "configured";
  } catch {
    checks.auth = "not_configured";
    status = "degraded";
  }

  checks.llm = getLlmMode();
  checks.embeddings = getEmbeddingMode();
  checks.storage = getStorageMode();

  return NextResponse.json(
    { status, checks, timestamp: new Date().toISOString() },
    { status: status === "ok" ? 200 : 503 },
  );
}
