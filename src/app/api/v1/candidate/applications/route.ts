import { after } from "next/server";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireCandidate } from "@/server/auth/guards";
import { candidateApplySchema, submitApplicationForCandidate } from "@/server/services/applications-service";
import { getCandidatePortalOverview } from "@/server/services/portal-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const ctx = await requireCandidate();
    const overview = await getCandidatePortalOverview(ctx.session);
    return jsonOk(overview.applications, { requestId });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const ctx = await requireCandidate();
    const input = await parseJson(request, candidateApplySchema);
    const application = await submitApplicationForCandidate(ctx.session, input);
    after(async () => {
      await dispatchOutbox().catch((err) => {
        console.error("[applications] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
      });
    });
    return jsonOk(application, { requestId, status: 201 });
  });
}
