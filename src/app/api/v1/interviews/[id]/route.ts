import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  getInterviewDetails,
  interviewUpdateSchema,
  updateInterview,
} from "@/server/services/interview-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const data = await getInterviewDetails(staff, id);
    return jsonOk(data, { requestId });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "schedule_interviews");
    const { id } = await context.params;
    const input = await parseJson(request, interviewUpdateSchema);
    const data = await updateInterview(staff, id, input);
    return jsonOk(data, { requestId });
  });
}
