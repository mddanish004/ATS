import { after } from "next/server";
import { apiRoute, jsonOk, paginationMeta, parseJson, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  applicationCreateSchema,
  applicationListQuerySchema,
  createApplication,
  listApplications,
} from "@/server/services/applications-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const query = parseQuery(request, applicationListQuerySchema);
    const result = await listApplications(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_applications");
    const input = await parseJson(request, applicationCreateSchema);
    const application = await createApplication(staff, input);
    after(async () => {
      await dispatchOutbox().catch((err) => {
        console.error("[applications] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
      });
    });
    return jsonOk(application, { requestId, status: 201 });
  });
}
