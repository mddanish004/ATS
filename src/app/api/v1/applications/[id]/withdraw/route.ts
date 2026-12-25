import { after } from "next/server";
import { z } from "zod";
import { apiRoute, jsonOk } from "@/server/http";
import { requireCandidate } from "@/server/auth/guards";
import { withdrawApplicationForCandidate } from "@/server/services/applications-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const ctx = await requireCandidate();
    const { id } = await context.params;
    // Ensure the user cannot probe others' applications (self-read RLS returns only owned rows).
    const application = await withdrawApplicationForCandidate(ctx.session, id);
    after(async () => {
      await dispatchOutbox().catch(() => undefined);
    });
    void z;
    return jsonOk(application, { requestId });
  });
}
