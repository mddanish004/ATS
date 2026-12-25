import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { listIntegrations } from "@/server/services/integrations-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "configure_integrations");
    const data = await listIntegrations(staff);
    return jsonOk(data, { requestId });
  });
}
