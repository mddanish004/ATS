import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { getApplicationDetails } from "@/server/services/applications-service";
import { runScreeningAgent } from "@/agents/screening";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "review_matches");
    const { id } = await context.params;
    await getApplicationDetails(staff, id);
    const summary = await runScreeningAgent({
      organizationId: staff.organizationId,
      applicationId: id,
      userId: staff.userId,
    });
    return jsonOk(summary, { requestId });
  });
}
