import { z } from "zod";
import { apiRoute, jsonOk, parseJson, parseWith } from "@/server/http";
import { requireCandidate } from "@/server/auth/guards";
import { candidateSelfUpdateSchema, updateCandidateSelf } from "@/server/services/candidates-service";

const envelope = z.looseObject({ candidateId: z.string().uuid() });

export async function PATCH(request: Request) {
  return apiRoute(request, async ({ requestId }) => {
    const ctx = await requireCandidate();
    const raw = await parseJson(request, envelope);
    const { candidateId, ...rest } = raw;
    const fields = parseWith(candidateSelfUpdateSchema, rest);
    const updated = await updateCandidateSelf(ctx.session.authUserId, candidateId, fields);
    return jsonOk(updated, { requestId });
  });
}
