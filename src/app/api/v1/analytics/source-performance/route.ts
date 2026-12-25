import { apiRoute, jsonOk, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { analyticsRangeSchema } from "@/server/services/analytics-service";
import { getSourcePerformance } from "@/server/services/analytics-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_analytics");
    const query = parseQuery(request, analyticsRangeSchema);
    const data = await getSourcePerformance(staff, query);
    return jsonOk(data, { requestId });
  });
}
