import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  getJobDetails,
  jobUpdateSchema,
  updateJob,
} from "@/server/services/jobs-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_jobs");
    const { id } = await context.params;
    const data = await getJobDetails(staff, id);
    return jsonOk(data, { requestId });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "create_jobs");
    const { id } = await context.params;
    const input = await parseJson(request, jobUpdateSchema);
    const job = await updateJob(staff, id, input);
    return jsonOk(job, { requestId });
  });
}
