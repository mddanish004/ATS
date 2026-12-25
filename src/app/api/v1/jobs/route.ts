import { apiRoute, jsonOk, paginationMeta, parseJson, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  createJob,
  jobCreateSchema,
  jobListQuerySchema,
  listJobs,
} from "@/server/services/jobs-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_jobs");
    const query = parseQuery(request, jobListQuerySchema);
    const result = await listJobs(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "create_jobs");
    const input = await parseJson(request, jobCreateSchema);
    const job = await createJob(staff, input);
    return jsonOk(job, { requestId, status: 201 });
  });
}
