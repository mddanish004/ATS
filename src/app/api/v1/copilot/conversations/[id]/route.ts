import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getConversation } from "@/server/services/copilot-service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "use_copilot");
    const { id } = await context.params;
    const data = await getConversation(staff, id);
    return jsonOk(data, { requestId });
  });
}
