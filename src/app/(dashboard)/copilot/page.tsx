import { CopilotChat } from "@/components/copilot-chat";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { can } from "@/server/auth/permissions";
import {
  getConversation,
  getSuggestedPrompts,
  listConversations,
} from "@/server/services/copilot-service";

export const metadata = { title: "AI Copilot" };

export default async function CopilotPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("use_copilot");
  const params = await searchParams;
  const conversations = await listConversations(staff);
  const conversationId = params.c?.trim() || null;
  let messages: Array<{
    id: string;
    role: string;
    content: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  }> = [];
  let resolvedConversationId: string | null = null;
  if (conversationId) {
    try {
      const data = await getConversation(staff, conversationId);
      resolvedConversationId = data.conversation.id;
      messages = data.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        metadata: (m.metadata ?? {}) as Record<string, unknown>,
        createdAt: new Date(m.createdAt).toISOString(),
      }));
    } catch {
      resolvedConversationId = null;
    }
  }
  const context = {
    page: params.page?.slice(0, 100),
    jobId: params.jobId,
    candidateId: params.candidateId,
    applicationId: params.applicationId,
  };
  const prompt = params.prompt?.slice(0, 2000) || null;

  return (
    <>
      <PageHeader
        title="AI Copilot"
        description="Conversational recruitment operations with permissioned tools and human approval for consequential actions. Tool calls and approval records are audited."
      />
      <CopilotChat
        key={`${resolvedConversationId ?? "new"}-${prompt ?? ""}`}
        conversations={conversations.map((c) => ({
          id: c.id,
          title: c.title,
          updatedAt: new Date(c.updatedAt).toISOString(),
        }))}
        initialConversationId={resolvedConversationId}
        initialMessages={messages}
        initialPrompt={prompt}
        context={context}
        canDecide={can(staff.role, "decide_approvals")}
        suggestedPrompts={getSuggestedPrompts(context.page)}
      />
    </>
  );
}
