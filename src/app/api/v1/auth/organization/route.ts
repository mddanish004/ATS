import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { updateOrganization, updateOrganizationSchema } from "@/server/services/auth-service";

export async function PATCH(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_org");
    const input = await parseJson(request, updateOrganizationSchema);
    const data = await updateOrganization(staff, input);
    return jsonOk(data, { requestId });
  });
}
