import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { summarizeInterviewFeedback } from "@/server/services/interview-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "submit_feedback");
    const { id } = await context.params;
    const data = await summarizeInterviewFeedback(staff, id);
    return jsonOk(data, { requestId });
  });
}
