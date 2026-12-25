import { after } from "next/server";
import { apiRoute, jsonOk } from "@/server/http";
import { errors, isAppError } from "@/lib/errors";
import { getSessionUser } from "@/server/auth/auth";
import { requireCandidate, requireStaff } from "@/server/auth/guards";
import { completeResumeUpload } from "@/server/services/resumes-service";
import { dispatchOutbox } from "@/server/workflows/dispatcher";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return apiRoute(request, async ({ requestId }) => {
    const session = await getSessionUser();
    if (!session) throw errors.unauthenticated();
    const { id } = await context.params;

    let result;
    let staff = null;
    try {
      staff = await requireStaff(request, "view_candidates");
    } catch (err) {
      if (!isAppError(err) || !["FORBIDDEN", "ORGANIZATION_REQUIRED"].includes(err.code)) throw err;
    }
    if (staff) {
      result = await completeResumeUpload({ kind: "staff", staff }, id);
    } else {
      const ctx = await requireCandidate();
      result = await completeResumeUpload({ kind: "candidate", session: ctx.session }, id);
    }

    if (result.status === "uploaded") {
      after(async () => {
        await dispatchOutbox().catch((err) => {
          console.error("[resumes] outbox dispatch failed", err instanceof Error ? err.message : "unknown");
        });
      });
    }
    return jsonOk(result, { requestId, status: 200 });
  });
}
