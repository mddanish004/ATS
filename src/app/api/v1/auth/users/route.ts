import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { listStaff } from "@/server/services/auth-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "manage_users");
    const data = await listStaff(staff);
    return jsonOk(data, { requestId });
  });
}
