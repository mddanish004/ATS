import { z } from "zod";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getAnalyticsInsights } from "@/server/services/analytics-service";

const schema = z.object({
  question: z.string().trim().max(500).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_analytics");
    const input = await parseJson(request, schema);
    const data = await getAnalyticsInsights(staff, input);
    return jsonOk(data, { requestId });
  });
}
