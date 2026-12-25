import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { z } from "zod";
import { requireStaff } from "@/server/auth/guards";
import { decideCopilotAction } from "@/server/services/copilot-service";

const bodySchema = z.object({ reason: z.string().trim().max(500).optional() }).default({});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "decide_approvals");
    const { id } = await context.params;
    const { reason } = await parseJson(request, bodySchema);
    const data = await decideCopilotAction(staff, id, "approve", reason);
    return jsonOk(data, { requestId });
  });
}
