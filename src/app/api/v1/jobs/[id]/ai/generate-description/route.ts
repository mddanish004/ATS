import { z } from "zod";
import { apiRoute, jsonOk, parseJson } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { generateJobDescription } from "@/agents/job-description";

const schema = z.object({
  prompt: z.string().trim().max(2000).optional(),
  apply: z.boolean().optional().default(false),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const staff = await requireStaff(request, "create_jobs");
    const { id } = await context.params;
    const input = await parseJson(request, schema);
    const suggestion = await generateJobDescription(staff, id, input);
    return jsonOk(suggestion, { requestId });
  });
}
