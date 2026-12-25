import { apiRoute, jsonOk, paginationMeta, parseJson, parseQuery } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  listWorkflows,
  startWorkflow,
  workflowListQuerySchema,
  workflowStartSchema,
} from "@/server/services/workflow-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_workflows");
    const query = parseQuery(request, workflowListQuerySchema);
    const result = await listWorkflows(staff, query);
    return jsonOk(result.items, {
      requestId,
      meta: paginationMeta(result.page, result.pageSize, result.total),
    });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_workflows");
    const input = await parseJson(request, workflowStartSchema);
    const workflow = await startWorkflow(staff, input);
    return jsonOk(workflow, { requestId, status: 201 });
  });
}
