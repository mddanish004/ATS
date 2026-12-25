import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { listResumesForStaff } from "@/server/services/resumes-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const data = await listResumesForStaff(staff, id);
    return jsonOk(data, { requestId });
  });
}
