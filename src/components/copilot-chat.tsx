"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Bot, Check, MessageSquarePlus, Send, X } from "lucide-react";
import { Alert, Badge, Button, Card, Textarea } from "@/components/ui";
import { apiRequest, formatDateTime, statusBadgeClass } from "@/lib/utils";

type ConversationRow = { id: string; title: string; updatedAt: string };
type MessageRow = {
  id: string;
  role: string;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};
type ToolCall = { tool: string; ok: boolean; latencyMs: number; error?: string };
type ApprovalCard = { approvalId: string; actionType?: string; subject?: string; status?: string; applicationId?: string };

export function CopilotChat({
  conversations,
  initialConversationId,
  initialMessages,
  initialPrompt,
  context,
  canDecide,
  suggestedPrompts,
}: {
  conversations: ConversationRow[];
  initialConversationId: string | null;
  initialMessages: MessageRow[];
  initialPrompt?: string | null;
  context: { jobId?: string; candidateId?: string; applicationId?: string; page?: string };
  canDecide: boolean;
  suggestedPrompts: string[];
}) {
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  const [conversationList, setConversationList] = useState(conversations);
  const [messages, setMessages] = useState<MessageRow[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [liveTools, setLiveTools] = useState<ToolCall[]>([]);
  const [liveApprovals, setLiveApprovals] = useState<ApprovalCard[]>([]);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const startedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    if (initialPrompt && !startedRef.current) {
      startedRef.current = true;
      void send(initialPrompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ensureConversation(firstMessage: string): Promise<string> {
    if (conversationId) return conversationId;
    const created = await apiRequest<{ id: string; title: string; updatedAt: string }>("/api/v1/copilot/conversations", {
      method: "POST",
      body: { title: firstMessage.replace(/\s+/g, " ").slice(0, 60) || "New conversation" },
    });
    setConversationId(created.id);
    setConversationList((prev) => [{ id: created.id, title: created.title, updatedAt: new Date().toISOString() }, ...prev]);
    window.history.replaceState(null, "", `/copilot?c=${created.id}`);
    return created.id;
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || sending) return;
    setError(null);
    setSending(true);
    setStatusText("Starting…");
    setLiveTools([]);
    setLiveApprovals([]);
    setInput("");

    const tempUser: MessageRow = {
      id: `local-user-${Date.now()}`,
      role: "user",
      content,
      metadata: {},
      createdAt: new Date().toISOString(),
    };
    const tempAssistant: MessageRow = {
      id: `local-assistant-${Date.now()}`,
      role: "assistant",
      content: "",
      metadata: {},
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUser, tempAssistant]);

    try {
      const cid = await ensureConversation(content);
      const response = await fetch(`/api/v1/copilot/conversations/${cid}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ content, context }),
        credentials: "same-origin",
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.includes("text/event-stream") || !response.body) {
        const json = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(json?.error?.message ?? `Request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantText = "";
      let donePayload: { assistantMessageId?: string; message?: string; toolCalls?: ToolCall[]; approvals?: ApprovalCard[] } | null = null;

      const handleEvent = (raw: string) => {
        for (const block of raw.split("\n\n")) {
          const line = block.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (event.type === "status") {
            setStatusText(String(event.message ?? "Working…"));
          } else if (event.type === "tool") {
            setLiveTools((prev) => [
              ...prev,
              {
                tool: String(event.tool),
                ok: Boolean(event.ok),
                latencyMs: Number(event.latencyMs ?? 0),
                ...(event.error ? { error: String(event.error) } : {}),
              },
            ]);
          } else if (event.type === "approval") {
            const ap = event.approval as ApprovalCard;
            if (ap?.approvalId) setLiveApprovals((prev) => [...prev, ap]);
          } else if (event.type === "token") {
            assistantText += String(event.token ?? "");
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAssistant.id ? { ...m, content: assistantText } : m)),
            );
          } else if (event.type === "done") {
            donePayload = event as typeof donePayload;
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const idx = buffer.lastIndexOf("\n\n");
        if (idx >= 0) {
          const ready = buffer.slice(0, idx + 2);
          buffer = buffer.slice(idx + 2);
          handleEvent(ready);
        }
      }
      if (buffer.trim()) handleEvent(buffer);
      const payload = donePayload as { assistantMessageId?: string; message?: string; toolCalls?: ToolCall[]; approvals?: ApprovalCard[] } | null;
      const finalContent = payload?.message ?? assistantText;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAssistant.id
            ? {
                ...m,
                id: payload?.assistantMessageId ?? m.id,
                content: finalContent,
                metadata: {
                  toolCalls: payload?.toolCalls ?? liveTools,
                  approvals: payload?.approvals ?? liveApprovals,
                },
              }
            : m,
        ),
      );
      setStatusText(null);
      setConversationList((prev) =>
        prev.map((c) => (c.id === cid ? { ...c, updatedAt: new Date().toISOString() } : c)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to send message");
      setMessages((prev) => prev.filter((m) => m.id !== tempAssistant.id));
      setStatusText(null);
      setInput(content);
    } finally {
      setSending(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(input);
  }

  async function decide(approvalId: string, decision: "approve" | "reject") {
    setApprovalBusy(`${approvalId}:${decision}`);
    setError(null);
    try {
      const res = await apiRequest<{ executed: boolean; pendingExecution?: boolean; approval: { status: string } }>(
        `/api/v1/copilot/actions/${approvalId}/${decision}`,
        { method: "POST", body: {} },
      );
      setApprovalNotes((prev) => ({
        ...prev,
        [approvalId]:
          decision === "reject"
            ? "Rejected — nothing executed."
            : res.pendingExecution
              ? "Approved — workflow resuming."
              : res.executed
                ? "Approved and executed."
                : `Approved (${res.approval.status}).`,
      }));
      setMessages((prev) =>
        prev.map((m) => {
          const meta = m.metadata as { approvals?: ApprovalCard[] };
          if (!Array.isArray(meta.approvals)) return m;
          return {
            ...m,
            metadata: {
              ...meta,
              approvals: meta.approvals.map((ap) =>
                ap.approvalId === approvalId ? { ...ap, status: res.approval.status } : ap,
              ),
            },
          };
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to decide approval");
    } finally {
      setApprovalBusy(null);
    }
  }

  const contextChips = [
    context.page ? `Page: ${context.page}` : null,
    context.jobId ? "Job context attached" : null,
    context.candidateId ? "Candidate context attached" : null,
    context.applicationId ? "Application context attached" : null,
  ].filter(Boolean);

  return (
    <div className="grid gap-5 lg:grid-cols-[250px_1fr]">
      <aside className="space-y-2">
        <Link
          href="/copilot"
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-card text-sm font-medium hover:bg-muted"
        >
          <MessageSquarePlus className="h-4 w-4" /> New conversation
        </Link>
        <div className="space-y-1 rounded-lg border border-border bg-card p-2">
          <p className="px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Conversations</p>
          {conversationList.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">No conversations yet.</p>
          ) : (
            conversationList.map((c) => (
              <Link
                key={c.id}
                href={`/copilot?c=${c.id}`}
                className={`block rounded-md px-2.5 py-2 text-sm ${
                  c.id === conversationId ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                <span className="line-clamp-2">{c.title}</span>
                <span className="mt-0.5 block text-[10px] text-muted-foreground">{formatDateTime(c.updatedAt)}</span>
              </Link>
            ))
          )}
        </div>
        <div className="rounded-lg border border-border bg-card p-3 text-xs leading-5 text-muted-foreground">
          The Copilot can read recruitment data in your organization, draft emails and request approvals. It cannot execute external actions or make hiring decisions without explicit human approval.
        </div>
      </aside>

      <Card className="flex min-h-[70vh] flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Bot className="h-4 w-4" /> Recruiter Copilot
            {conversationId ? <span className="font-mono text-[11px] font-normal text-muted-foreground">{conversationId.slice(0, 8)}</span> : null}
          </div>
          {contextChips.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {contextChips.map((chip) => <Badge key={String(chip)}>{chip}</Badge>)}
            </div>
          ) : null}
        </div>

        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted"><Bot className="h-5 w-5 text-muted-foreground" /></div>
              <p className="mt-3 text-sm font-medium">Ask about candidates, applications, interviews or analytics</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Try a suggested prompt below. Consequential actions (emails, schedules, stage changes) become approval cards for your explicit decision.
              </p>
              <div className="mt-4 flex max-w-xl flex-wrap justify-center gap-2">
                {suggestedPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void send(p)}
                    className="rounded-full border border-border bg-background px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => {
              const meta = m.metadata as { toolCalls?: ToolCall[]; approvals?: ApprovalCard[]; memory?: unknown };
              return (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[85%] space-y-2 ${m.role === "user" ? "items-end" : ""}`}>
                    <div
                      className={`whitespace-pre-wrap rounded-lg px-3.5 py-2.5 text-sm leading-6 ${
                        m.role === "user" ? "bg-primary text-primary-foreground" : "border border-border bg-muted/40 text-foreground"
                      }`}
                    >
                      {m.content || (m.id.startsWith("local-assistant") && sending ? "Thinking…" : "")}
                    </div>
                    {m.role === "assistant" && meta.toolCalls && meta.toolCalls.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {meta.toolCalls.map((t, idx) => (
                          <Badge key={idx} className={t.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300" : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300"}>
                            {t.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} {t.tool} · {t.latencyMs}ms
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    {m.role === "assistant" && meta.approvals && meta.approvals.length > 0 ? (
                      <div className="space-y-2">
                        {meta.approvals.map((ap, idx) =>
                          ap.approvalId ? (
                            <div key={`${ap.approvalId}-${idx}`} className="rounded-md border border-border bg-card p-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">{ap.actionType?.replace(/_/g, " ") ?? "Action"}{ap.subject ? ` — ${ap.subject}` : ""}</span>
                                <Badge className={statusBadgeClass(ap.status ?? "pending")}>{ap.status ?? "pending"}</Badge>
                              </div>
                              <p className="mt-1 font-mono text-[10px] text-muted-foreground">Approval {ap.approvalId}</p>
                              {canDecide && (ap.status === "pending" || !ap.status) ? (
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  <Button size="sm" variant="primary" onClick={() => void decide(ap.approvalId, "approve")} disabled={approvalBusy !== null}>
                                    {approvalBusy === `${ap.approvalId}:approve` ? "Approving…" : "Approve"}
                                  </Button>
                                  <Button size="sm" variant="outline" onClick={() => void decide(ap.approvalId, "reject")} disabled={approvalBusy !== null}>
                                    {approvalBusy === `${ap.approvalId}:reject` ? "Rejecting…" : "Reject"}
                                  </Button>
                                </div>
                              ) : null}
                              {approvalNotes[ap.approvalId] ? <p className="mt-1.5 text-[11px] text-muted-foreground">{approvalNotes[ap.approvalId]}</p> : null}
                            </div>
                          ) : null,
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
          {sending ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
              {statusText ?? "Working…"}
              {liveTools.length > 0 ? ` · ${liveTools.map((t) => t.tool).join(", ")}` : ""}
              {liveApprovals.length > 0 ? ` · ${liveApprovals.length} approval card(s) prepared` : ""}
            </div>
          ) : null}
        </div>

        <div className="space-y-2 border-t border-border px-5 py-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <form onSubmit={onSubmit} className="flex items-end gap-2">
            <label htmlFor="copilot-input" className="sr-only">Message Copilot</label>
            <Textarea
              id="copilot-input"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              placeholder="Ask about candidates, draft emails, check approvals, explain analytics…"
              className="min-h-11 resize-none"
              disabled={sending}
            />
            <Button type="submit" variant="primary" disabled={sending || !input.trim()}>
              <Send className="h-4 w-4" /> Send
            </Button>
          </form>
          <p className="text-[11px] text-muted-foreground">
            Enter to send · Shift+Enter for new line. Copilot outputs are recommendations; external actions always require approval.
          </p>
        </div>
      </Card>
    </div>
  );
}
