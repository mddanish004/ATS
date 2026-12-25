import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { updateStaffUser, updateUserSchema } from "@/server/services/auth-service";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_users");
    const { id } = await context.params;
    const input = await parseJson(request, updateUserSchema);
    const data = await updateStaffUser(staff, id, input);
    return jsonOk(data, { requestId });
  });
}
