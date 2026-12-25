import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { cancelInterview } from "@/server/services/interview-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "schedule_interviews");
    const { id } = await context.params;
    const data = await cancelInterview(staff, id);
    return jsonOk(data, { requestId });
  });
}
