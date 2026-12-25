import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { generateInterviewQuestions } from "@/server/services/interview-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "submit_feedback");
    const { id } = await context.params;
    const data = await generateInterviewQuestions(staff, id);
    return jsonOk(data, { requestId });
  });
}
