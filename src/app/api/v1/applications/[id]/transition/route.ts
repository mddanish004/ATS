import { after } from "next/server";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { stageTransitionSchema, transitionApplicationStage } from "@/server/services/applications-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_applications");
    const { id } = await context.params;
    const input = await parseJson(request, stageTransitionSchema);
    const application = await transitionApplicationStage(staff, id, input);
    after(async () => {
      await dispatchOutbox().catch((err) => {
        console.error("[applications] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
      });
    });
    return jsonOk(application, { requestId });
  });
}
