import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getApproval } from "@/server/services/approvals-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "decide_approvals");
    const { id } = await context.params;
    const data = await getApproval(staff, id);
    return jsonOk(data, { requestId });
  });
}
