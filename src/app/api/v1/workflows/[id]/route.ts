import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getWorkflowDetails } from "@/server/services/workflow-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_workflows");
    const { id } = await context.params;
    const data = await getWorkflowDetails(staff, id);
    return jsonOk(data, { requestId });
  });
}
