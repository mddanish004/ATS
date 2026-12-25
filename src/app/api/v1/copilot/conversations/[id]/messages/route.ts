import { apiRoute, jsonError, jsonOk, parseJson, assertSameOrigin, clientIp } from "@/server/http";
import { requireStaff } from "@/server/auth/guards";
import { sendCopilotMessage, sendMessageSchema } from "@/server/services/copilot-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = crypto.randomUUID();
  try {
    assertSameOrigin(request);
    const staff = await requireStaff(request, "use_copilot");
    const { id } = await context.params;
    const input = await parseJson(request, sendMessageSchema);
    const result = await sendCopilotMessage(staff, id, input, requestId);
    void clientIp(request);

    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream")) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (payload: Record<string, unknown>) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          };
          send({ type: "status", message: "Intent understood", intent: result.intent });
          for (const tool of result.toolCalls) {
            send({ type: "tool", tool: tool.tool, ok: tool.ok, latencyMs: tool.latencyMs, error: tool.error });
          }
          for (const approval of result.approvals) {
            send({ type: "approval", approval });
          }
          const chunks = result.response.match(/.{1,64}(\s|$)/g) ?? [result.response];
          for (const chunk of chunks) {
            send({ type: "token", token: chunk });
            await new Promise((resolve) => setTimeout(resolve, 8));
          }
          send({
            type: "done",
            conversationId: result.conversationId,
            assistantMessageId: result.assistantMessageId,
            message: result.response,
            toolCalls: result.toolCalls,
            approvals: result.approvals,
          });
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "x-request-id": requestId,
        },
      });
    }

    return jsonOk(result, { requestId });
  } catch (err) {
    return jsonError(err, requestId);
  }
}
