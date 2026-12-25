import { apiRoute, jsonOk } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { generateMatchForApplication } from "@/server/services/applications-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "review_matches");
    const { id } = await context.params;
    const match = await generateMatchForApplication(staff, id);
    return jsonOk(match, { requestId });
  });
}
