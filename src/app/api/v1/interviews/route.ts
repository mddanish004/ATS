import { after } from "next/server";
import { apiRoute, jsonOk, paginationMeta, parseJson, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  createInterview,
  interviewCreateSchema,
  interviewListQuerySchema,
  listInterviews,
} from "@/server/services/interview-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const query = parseQuery(request, interviewListQuerySchema);
    const result = await listInterviews(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "schedule_interviews");
    const input = await parseJson(request, interviewCreateSchema);
    const interview = await createInterview(staff, input);
    after(async () => {
      await dispatchOutbox().catch((err) => {
        console.error("[interviews] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
      });
    });
    return jsonOk(interview, { requestId, status: 201 });
  });
}
