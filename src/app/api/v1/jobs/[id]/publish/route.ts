import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { publishJob } from "@/server/services/jobs-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "create_jobs");
    const { id } = await context.params;
    const job = await publishJob(staff, id);
    return jsonOk(job, { requestId });
  });
}
