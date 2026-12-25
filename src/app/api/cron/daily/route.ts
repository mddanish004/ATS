import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { runDailyMaintenance } from "@/server/services/cron-service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const provided = header.slice("Bearer ".length).trim();
  const expected = getEnv().CRON_SECRET;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  const requestId = crypto.randomUUID();
  if (!authorized(request)) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Invalid cron credentials", details: {}, request_id: requestId } },
      { status: 401, headers: { "x-request-id": requestId } },
    );
  }
  try {
    const summary = await runDailyMaintenance();
    return NextResponse.json(
      { data: summary },
      { headers: { "x-request-id": requestId } },
    );
  } catch (err) {
    console.error("[cron] daily maintenance failed", requestId, err);
    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Daily maintenance failed",
          details: {},
          request_id: requestId,
        },
      },
      { status: 500, headers: { "x-request-id": requestId } },
    );
  }
}
