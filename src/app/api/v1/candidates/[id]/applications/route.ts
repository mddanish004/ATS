import { z } from "zod";
import { apiRoute, jsonOk, paginationMeta, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { listApplications } from "@/server/services/applications-service";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const query = parseQuery(request, querySchema);
    const result = await listApplications(staff, { ...query, candidateId: id });
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}
