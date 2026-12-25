import { apiRoute, jsonOk, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { availabilityQuerySchema, getInterviewerAvailability } from "@/server/services/interview-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "schedule_interviews");
    const query = parseQuery(request, availabilityQuerySchema);
    const data = await getInterviewerAvailability(staff, query);
    return jsonOk(data, { requestId });
  });
}
