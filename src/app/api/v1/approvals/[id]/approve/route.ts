import { z } from "zod";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { decideApproval } from "@/server/services/approvals-service";

const bodySchema = z.object({ reason: z.string().trim().max(500).optional() }).default({});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "decide_approvals");
    const { id } = await context.params;
    const { reason } = await parseJson(request, bodySchema);
    const data = await decideApproval(staff, id, "approve", reason);
    return jsonOk(data, { requestId });
  });
}
