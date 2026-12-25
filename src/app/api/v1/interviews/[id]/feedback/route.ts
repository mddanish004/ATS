import { after } from "next/server";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { feedbackCreateSchema, submitInterviewFeedback } from "@/server/services/interview-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "submit_feedback");
    const { id } = await context.params;
    const input = await parseJson(request, feedbackCreateSchema);
    const data = await submitInterviewFeedback(staff, id, input);
    after(async () => {
      await dispatchOutbox().catch((err) => {
        console.error("[interviews] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
      });
    });
    return jsonOk(data, { requestId, status: 201 });
  });
}
