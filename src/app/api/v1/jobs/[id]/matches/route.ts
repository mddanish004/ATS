import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { listJobMatches } from "@/server/services/jobs-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "review_matches");
    const { id } = await context.params;
    const data = await listJobMatches(staff, id);
    return jsonOk(data, { requestId });
  });
}
