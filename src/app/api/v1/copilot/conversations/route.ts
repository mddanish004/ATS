import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import {
  createConversation,
  createConversationSchema,
  listConversations,
} from "@/server/services/copilot-service";

export async function GET(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "use_copilot");
    const data = await listConversations(staff);
    return jsonOk(data, { requestId });
  });
}

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "use_copilot");
    const input = await parseJson(request, createConversationSchema);
    const data = await createConversation(staff, input);
    return jsonOk(data, { requestId, status: 201 });
  });
}
