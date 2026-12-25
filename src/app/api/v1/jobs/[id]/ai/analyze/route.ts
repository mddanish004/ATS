import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { analyzeJobDescription } from "@/agents/job-description";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_jobs");
    const { id } = await context.params;
    const analysis = await analyzeJobDescription(staff, id);
    return jsonOk(analysis, { requestId });
  });
}
