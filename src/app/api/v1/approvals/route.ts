import { apiRoute, jsonOk, paginationMeta, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { approvalListQuerySchema, listApprovals } from "@/server/services/approvals-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "decide_approvals");
    const query = parseQuery(request, approvalListQuerySchema);
    const result = await listApprovals(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}
