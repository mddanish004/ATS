import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { exportCandidateData } from "@/server/services/candidates-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_org");
    const { id } = await context.params;
    const data = await exportCandidateData(staff, id);
    return jsonOk(data, { requestId });
  });
}
