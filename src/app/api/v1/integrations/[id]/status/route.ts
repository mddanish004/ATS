import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getIntegrationStatus } from "@/server/services/integrations-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "configure_integrations");
    const { id } = await context.params;
    const data = await getIntegrationStatus(staff, id);
    return jsonOk(data, { requestId });
  });
}
