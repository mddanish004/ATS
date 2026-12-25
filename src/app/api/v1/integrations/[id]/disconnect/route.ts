import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { disconnectIntegration } from "@/server/services/integrations-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "configure_integrations");
    const { id } = await context.params;
    const data = await disconnectIntegration(staff, id);
    return jsonOk(data, { requestId });
  });
}
