import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  applicationUpdateSchema,
  getApplicationDetails,
  updateApplication,
} from "@/server/services/applications-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "view_candidates");
    const { id } = await context.params;
    const data = await getApplicationDetails(staff, id);
    return jsonOk(data, { requestId });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_applications");
    const { id } = await context.params;
    const input = await parseJson(request, applicationUpdateSchema);
    const data = await updateApplication(staff, id, input);
    return jsonOk(data, { requestId });
  });
}
