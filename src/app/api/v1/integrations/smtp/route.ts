import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { configureSmtp, smtpSchema } from "@/server/services/integrations-service";

export async function POST(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "configure_integrations");
    const input = await parseJson(request, smtpSchema);
    const data = await configureSmtp(staff, input);
    return jsonOk(data, { requestId, status: 201 });
  });
}
