import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { UNTRUSTED_DATA_GUARD, getLLMProvider } from "@/lib/ai/index";
import type { ToolContext } from "@/agents/tools";
import { executeTool } from "@/agents/tools";

type PlannedTool = { tool: string; args: Record<string, unknown> };
type ToolSummary = { tool: string; ok: boolean; error?: string; latencyMs: number };
type ApprovalSummary = {
  approvalId: string;
  actionType?: string;
  subject?: string;
  status?: string;
  applicationId?: string;
};

type CopilotMemory = {
  lastJobId?: string;
  lastJobTitle?: string;
  lastCandidates?: Array<{
    applicationId: string;
    candidateId: string;
    candidateName: string;
    overallScore: number;
  }>;
  lastCandidateId?: string;
  lastApprovals?: ApprovalSummary[];
};

type CopilotGraphState = {
  userMessage: string;
  intent: string;
  context: Record<string, string>;
  memory: CopilotMemory;
  plan: PlannedTool[];
  toolResults: Array<{ tool: string; ok: boolean; data?: unknown; error?: string; latencyMs: number }>;
  response: string;
  updatedMemory: CopilotMemory;
  approvals: ApprovalSummary[];
};

const CopilotStateAnnotation = Annotation.Root({
  userMessage: Annotation<string>(),
  intent: Annotation<string>(),
  context: Annotation<Record<string, string>>(),
  memory: Annotation<CopilotMemory>(),
  plan: Annotation<PlannedTool[]>(),
  toolResults: Annotation<Array<{ tool: string; ok: boolean; data?: unknown; error?: string; latencyMs: number }>>(),
  response: Annotation<string>(),
  updatedMemory: Annotation<CopilotMemory>(),
  approvals: Annotation<ApprovalSummary[]>(),
});

type Config = {
  configurable?: { toolContext?: ToolContext };
};

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

function parseCount(text: string): number | null {
  const m = text.match(/\b(?:top|first|last|best)\s+(one|two|three|four|five|\d+)\b/i);
  if (m?.[1]) return NUMBER_WORDS[m[1].toLowerCase()] ?? Number(m[1]) ?? null;
  const n = text.match(/\b(one|two|three|four|five|\d+)\b/i);
  if (n?.[1] && /approve|reject|draft|prepare/i.test(text)) return NUMBER_WORDS[n[1].toLowerCase()] ?? Number(n[1]);
  return null;
}

function classifyIntent(message: string, context: Record<string, string>, memory: CopilotMemory): string {
  const msg = message.toLowerCase();
  if (/\b(approve|reject)\b/.test(msg)) return /\breject\b/.test(msg) ? "reject_actions" : "approve_actions";
  if (/\b(draft|prepare|write|create)\b.*\b(invitation|invitations|email|emails|follow[- ]?up)\b/.test(msg)) {
    return "draft_emails";
  }
  if (
    /\b(best|top|find|show|recommend|suggest|match|matching|suitable)\b.*\b(candidates?|matches|applicants?)\b/.test(msg) ||
    /\bcandidates?\b.*\bfor\b/.test(msg)
  ) {
    return "search_candidates";
  }
  if (/\b(pending|awaiting|overdue|follow[- ]?ups?|to-?do|tasks?|awaiting feedback)\b/.test(msg)) {
    return "pending_tasks";
  }
  if (/\bapprov(al|als|e|ed)?\b/.test(msg)) return "list_approvals";
  if (/\b(funnel|time[- ]to[- ]hire|time[- ]to[- ]fill|analytics|metrics|bottlenecks?|drop[- ]?off|performance|report|conversion|sources?)\b/.test(msg)) {
    return "analytics";
  }
  if (/\b(job description|jd|job posting|improve.*description|generate.*description)\b/.test(msg)) {
    return "job_description";
  }
  if (/\binterview questions?\b/.test(msg)) return "interview_questions";
  if (/\b(recent|latest|new)\b.*\bapplications?\b/.test(msg) || /\bsummarize.*applications?\b/.test(msg)) {
    return "recent_applications";
  }
  if (
    (context.applicationId || context.candidateId || memory.lastCandidateId) &&
    /\b(summar|screen|profile|explain|review|tell me about)\b/.test(msg)
  ) {
    return "candidate_summary";
  }
  return "general";
}

function extractJobTitle(message: string): string | null {
  const quoted = message.match(/["“']([^"”']{2,120})["”']/);
  if (quoted?.[1]) return quoted[1].trim();
  const forMatch = message.match(/\bfor\s+(?:the\s+|our\s+)?(.+?)(?:\s+(?:role|position|opening|job))?(?:[.?!]|$)/i);
  if (forMatch?.[1]) {
    const candidate = forMatch[1].replace(/^(?:role|position)\s+/i, "").trim();
    if (candidate.length > 1 && candidate.length < 120 && !/^(me|it|this|that)$/i.test(candidate)) return candidate;
  }
  const candidatesFor = message.match(/\bcandidates?\s+for\s+(.+?)(?:[.?!]|$)/i);
  if (candidatesFor?.[1]) return candidatesFor[1].trim();
  return null;
}

function buildPlan(state: CopilotGraphState): PlannedTool[] {
  const msg = state.userMessage;
  const lower = msg.toLowerCase();
  const { context, memory, intent } = state;
  const limit = parseCount(msg) ?? 6;

  switch (intent) {
    case "search_candidates": {
      const jobTitle = extractJobTitle(msg);
      if (jobTitle) return [{ tool: "search_candidates", args: { jobTitle, limit } }];
      if (context.jobId) return [{ tool: "search_candidates", args: { jobId: context.jobId, limit } }];
      if (memory.lastJobId && /\b(top|more|other|again)\b/.test(lower)) {
        return [{ tool: "search_candidates", args: { jobId: memory.lastJobId, limit } }];
      }
      return [];
    }
    case "draft_emails": {
      let applicationIds: string[] = [];
      if (context.applicationId) {
        applicationIds = [context.applicationId];
      } else if (memory.lastCandidates && memory.lastCandidates.length > 0) {
        const count = parseCount(msg) ?? Math.min(3, memory.lastCandidates.length);
        applicationIds = memory.lastCandidates.slice(0, count).map((c) => c.applicationId);
      }
      if (applicationIds.length === 0) return [];
      const purpose = /invitation/.test(lower)
        ? "interview_invitation"
        : /follow/.test(lower)
          ? "follow_up"
          : /offer/.test(lower)
            ? "offer"
            : /reject/.test(lower)
              ? "rejection"
              : "status_update";
      return [
        {
          tool: "draft_application_emails",
          args: {
            applicationIds: applicationIds.slice(0, 10),
            purpose,
            instruction: msg.slice(0, 500),
          },
        },
      ];
    }
    case "approve_actions":
    case "reject_actions": {
      const decision = intent === "approve_actions" ? "approve" : "reject";
      const idMatch = msg.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (idMatch?.[0]) {
        return [{ tool: "decide_approval", args: { approvalId: idMatch[0], decision } }];
      }
      const pending = (memory.lastApprovals ?? []).filter((a) => !a.status || a.status === "pending" || a.status === "approved");
      if (pending.length === 0) return [];
      const count = /\ball\b/.test(lower) ? pending.length : parseCount(msg) ?? 1;
      const chosen = pending.slice(0, Math.min(count, pending.length));
      return chosen.map((a) => ({ tool: "decide_approval", args: { approvalId: a.approvalId, decision } }));
    }
    case "pending_tasks":
      return [{ tool: "get_pending_tasks", args: {} }];
    case "list_approvals":
      return [{ tool: "list_pending_approvals", args: {} }];
    case "analytics":
      return [{ tool: "get_analytics_summary", args: { question: msg.slice(0, 500) } }];
    case "job_description":
      return [{ tool: "generate_job_description", args: { jobId: context.jobId, prompt: msg.slice(0, 1500) } }];
    case "interview_questions":
      return [
        {
          tool: "generate_interview_questions",
          args: {
            applicationId: context.applicationId ?? memory.lastCandidates?.[0]?.applicationId,
          },
        },
      ];
    case "recent_applications":
      return [{ tool: "list_recent_applications", args: { limit: parseCount(msg) ?? 8 } }];
    case "candidate_summary": {
      const applicationId = context.applicationId ?? memory.lastCandidates?.[0]?.applicationId;
      if (applicationId) return [{ tool: "get_candidate_screening", args: { applicationId } }];
      const candidateId = context.candidateId ?? memory.lastCandidateId;
      if (candidateId) return [{ tool: "get_candidate_profile", args: { candidateId } }];
      return [];
    }
    default:
      return [];
  }
}

function updateMemory(
  memory: CopilotMemory,
  plan: PlannedTool[],
  results: CopilotGraphState["toolResults"],
): { updatedMemory: CopilotMemory; approvals: ApprovalSummary[] } {
  const updated: CopilotMemory = {
    ...memory,
    lastCandidates: memory.lastCandidates ? [...memory.lastCandidates] : undefined,
    lastApprovals: memory.lastApprovals ? [...memory.lastApprovals] : undefined,
  };
  let approvals: ApprovalSummary[] = [];

  results.forEach((result, idx) => {
    if (!result.ok) return;
    const tool = plan[idx]?.tool ?? result.tool;
    const data = result.data as Record<string, unknown> | undefined;
    if (!data) return;

    if (tool === "search_candidates" && Array.isArray(data.candidates)) {
      const list = (data.candidates as Array<Record<string, unknown>>).map((c) => ({
        applicationId: String(c.applicationId ?? ""),
        candidateId: String(c.candidateId ?? ""),
        candidateName: String(c.candidateName ?? "Candidate"),
        overallScore: Number(c.overallScore ?? 0),
      }));
      updated.lastCandidates = list.filter((c) => c.applicationId);
      updated.lastJobId = typeof data.jobId === "string" ? data.jobId : updated.lastJobId;
      updated.lastJobTitle = typeof data.jobTitle === "string" ? data.jobTitle : updated.lastJobTitle;
      updated.lastCandidateId = list[0]?.candidateId ?? updated.lastCandidateId;
    }

    if (tool === "draft_application_emails" && Array.isArray(data.drafts)) {
      const drafted = (data.drafts as Array<Record<string, unknown>>)
        .filter((d) => typeof d.approvalId === "string")
        .map((d) => ({
          approvalId: String(d.approvalId),
          actionType: "SEND_EMAIL",
          subject: typeof d.subject === "string" ? d.subject : undefined,
          status: typeof d.status === "string" ? d.status : "pending",
          applicationId: typeof d.applicationId === "string" ? d.applicationId : undefined,
        }));
      updated.lastApprovals = [...drafted, ...(updated.lastApprovals ?? [])];
      approvals = drafted;
      const skipped = (data.drafts as Array<Record<string, unknown>>).filter((d) => d.status === "skipped");
      if (skipped.length > 0) {
        approvals = approvals.concat(
          skipped.map((d) => ({
            approvalId: "",
            actionType: "SEND_EMAIL",
            status: "skipped",
            applicationId: typeof d.applicationId === "string" ? d.applicationId : undefined,
          })),
        );
      }
    }

    if (tool === "list_pending_approvals" && Array.isArray(data.approvals)) {
      const listed = (data.approvals as Array<Record<string, unknown>>).map((a) => ({
        approvalId: String(a.approvalId),
        actionType: typeof a.actionType === "string" ? a.actionType : undefined,
        subject:
          typeof (a.payload as Record<string, unknown> | undefined)?.subject === "string"
            ? String((a.payload as Record<string, unknown>).subject)
            : undefined,
        status: "pending",
      }));
      updated.lastApprovals = listed;
      approvals = listed;
    }

    if (
      (tool === "propose_interview_schedule" || tool === "propose_stage_change") &&
      typeof data.approvalId === "string"
    ) {
      const entry: ApprovalSummary = {
        approvalId: data.approvalId,
        actionType: tool === "propose_interview_schedule" ? "SCHEDULE_INTERVIEW" : "CHANGE_APPLICATION_STAGE",
        status: typeof data.status === "string" ? data.status : "pending",
        applicationId: typeof data.applicationId === "string" ? data.applicationId : undefined,
      };
      updated.lastApprovals = [entry, ...(updated.lastApprovals ?? [])];
      approvals = [entry];
    }

    if (tool === "decide_approval" && typeof data.approvalId === "string") {
      const status = typeof data.status === "string" ? data.status : undefined;
      updated.lastApprovals = (updated.lastApprovals ?? []).map((a) =>
        a.approvalId === data.approvalId ? { ...a, status } : a,
      );
      approvals = [
        {
          approvalId: data.approvalId,
          status,
          actionType: "APPROVAL_DECISION",
        },
      ];
    }

    if ((tool === "get_candidate_profile" || tool === "get_candidate_screening") && typeof data.candidateId === "string") {
      updated.lastCandidateId = data.candidateId;
    } else if (tool === "get_candidate_screening" && typeof data.applicationId === "string") {
      const matched = (updated.lastCandidates ?? []).find((c) => c.applicationId === data.applicationId);
      if (matched) updated.lastCandidateId = matched.candidateId;
    }
  });

  return { updatedMemory: updated, approvals };
}

function formatResponse(state: CopilotGraphState): string {
  const results = state.toolResults;
  if (state.plan.length === 0) {
    switch (state.intent) {
      case "search_candidates":
        return "Which job should I search candidates for? Include the role title, or open a job page and ask again. I can also draft invitation emails after you pick candidates.";
      case "draft_emails":
        return "I need candidate targets first. Ask me to find matching candidates for a role, then tell me which ones (for example, \"draft interview invitations for the top three\").";
      case "approve_actions":
      case "reject_actions":
        return "I don't have pending approvals in this conversation yet. Ask me to list pending approvals, or open the Approval Center to pick an action.";
      default:
        return "I can help with finding matching candidates, summarizing applications, drafting candidate emails (with human approval), checking pending tasks, interview questions, job descriptions and recruitment analytics. What would you like to do?";
    }
  }

  const lines: string[] = [];
  results.forEach((result, idx) => {
    const plan = state.plan[idx];
    if (!result.ok) {
      lines.push(`I couldn't complete ${result.tool}: ${result.error ?? "tool failed"}.`);
      return;
    }
    const data = (result.data ?? {}) as Record<string, unknown>;
    switch (result.tool) {
      case "search_candidates": {
        const candidates = (data.candidates as Array<Record<string, unknown>> | undefined) ?? [];
        if (candidates.length === 0) {
          lines.push(String(data.message ?? "No matching candidates were found for that role."));
          const available = (data.availableJobs as Array<Record<string, unknown>> | undefined) ?? [];
          if (available.length > 0) {
            lines.push(`Available jobs: ${available.map((j) => `${j.title} (${j.status})`).join(", ")}.`);
          }
          break;
        }
        lines.push(
          `I reviewed ${data.totalApplications ?? candidates.length} application(s) for ${data.jobTitle}. Ranked by explainable resume evidence:`,
        );
        candidates.forEach((c, i) => {
          lines.push(
            `${i + 1}. ${c.candidateName} — match ${Number(c.overallScore).toFixed(1)}/100 · ${String(c.currentStage).replace(/_/g, " ")} (application ${c.applicationId})`,
          );
        });
        lines.push("Scores are recommendations for human review; no candidate has been advanced or rejected.");
        break;
      }
      case "draft_application_emails": {
        const drafts = (data.drafts as Array<Record<string, unknown>> | undefined) ?? [];
        const created = drafts.filter((d) => d.approvalId);
        const skipped = drafts.filter((d) => d.status === "skipped");
        lines.push(`I prepared ${created.length} email draft(s) for review.`);
        created.forEach((d, i) => {
          lines.push(`${i + 1}. To ${d.to}: "${d.subject}" — approval ${d.approvalId}`);
        });
        if (skipped.length > 0) lines.push(`${skipped.length} application(s) were skipped (candidate opted out).`);
        lines.push("Nothing has been sent. Approve actions here (e.g., \"Approve the first two\") or in the Approval Center to execute them.");
        break;
      }
      case "list_pending_approvals": {
        const approvals = (data.approvals as Array<Record<string, unknown>> | undefined) ?? [];
        if (approvals.length === 0) {
          lines.push("There are no pending approvals right now.");
          break;
        }
        lines.push(`${approvals.length} pending approval(s):`);
        approvals.forEach((a, i) => {
          const payload = (a.payload as Record<string, unknown> | undefined) ?? {};
          const subject = typeof payload.subject === "string" ? ` — ${payload.subject}` : "";
          lines.push(`${i + 1}. ${String(a.actionType).replace(/_/g, " ")}${subject} (approval ${a.approvalId})`);
        });
        lines.push('You can say "Approve the first one" or "Reject the second one".');
        break;
      }
      case "decide_approval": {
        const status = String(data.status ?? (data.executed ? "executed" : data.decision));
        const pending = data.pendingExecution ? " Approved. Execution is in progress through its workflow." : data.executed ? " Approved and executed." : " Recorded.";
        lines.push(`Approval ${data.approvalId}: ${String(data.decision)}d — status ${status}.${pending}`);
        if (data.decision === "reject") lines.push("The action was not executed.");
        break;
      }
      case "get_pending_tasks": {
        lines.push("Pending work summary:");
        lines.push(`- Approvals waiting: ${String(data.pendingApprovals)}`);
        lines.push(`- Applications awaiting review: ${String(data.applicationsAwaitingReview)}`);
        lines.push(`- Upcoming interviews: ${String(data.upcomingInterviews)}`);
        lines.push(`- Applications in interview stage: ${String(data.inInterviewStage)}`);
        const sample = (data.applicationsAwaitingReviewSample as Array<Record<string, unknown>> | undefined) ?? [];
        if (sample.length > 0) {
          lines.push("Newest applications awaiting review:");
          sample.forEach((a, i) => lines.push(`${i + 1}. ${a.candidateName} — ${a.jobTitle} (application ${a.applicationId})`));
        }
        break;
      }
      case "get_candidate_screening": {
        lines.push(String(data.summary ?? "Screening summary is not available."));
        const questions = (data.questionsForReview as string[] | undefined) ?? [];
        if (questions.length > 0) lines.push(`Questions to verify: ${questions.slice(0, 4).join(" | ")}`);
        lines.push("This summary distinguishes extracted resume facts from AI interpretation and is not a hiring decision.");
        break;
      }
      case "get_candidate_profile": {
        lines.push(
          `${String(data.fullName ?? "Candidate")}${data.headline ? ` — ${String(data.headline)}` : ""}${data.location ? ` · ${String(data.location)}` : ""}`,
        );
        const skills = (data.skills as Array<Record<string, unknown>> | undefined) ?? [];
        if (skills.length > 0) lines.push(`Skills: ${skills.slice(0, 10).map((s) => String(s.name)).join(", ")}`);
        const apps = (data.applications as Array<Record<string, unknown>> | undefined) ?? [];
        if (apps.length > 0) {
          apps.forEach((a) => lines.push(`- ${a.jobTitle}: ${String(a.stage).replace(/_/g, " ")}, match ${a.score ? Number(a.score).toFixed(1) : "n/a"}`));
        }
        break;
      }
      case "list_recent_applications": {
        const apps = (data.applications as Array<Record<string, unknown>> | undefined) ?? [];
        lines.push(`${data.total ?? apps.length} application(s), most recent first:`);
        apps.forEach((a, i) => {
          lines.push(`${i + 1}. ${a.candidateName} → ${a.jobTitle} · ${String(a.stage).replace(/_/g, " ")} (${String(a.status)})`);
        });
        break;
      }
      case "generate_job_description": {
        lines.push(String(data.summary ?? "Job description suggestion generated."));
        const missing = (data.missingInformation as string[] | undefined) ?? [];
        if (missing.length > 0) lines.push(`Missing information: ${missing.slice(0, 4).join(" ")}`);
        const issues = (data.wordingIssues as Array<Record<string, unknown>> | undefined) ?? [];
        if (issues.length > 0) lines.push(`Wording flags: ${issues.map((i) => i.phrase).join(", ")}`);
        lines.push("This is a draft suggestion; review and save it in the job form. Nothing was published.");
        break;
      }
      case "generate_interview_questions": {
        const questions = (data.questions as Array<Record<string, unknown>> | undefined) ?? [];
        lines.push(`Generated ${questions.length} job-related interview question(s):`);
        questions.slice(0, 6).forEach((q, i) => lines.push(`${i + 1}. ${q.question}`));
        lines.push("The full kit and rubric are saved with the interview.");
        break;
      }
      case "get_analytics_summary": {
        lines.push(String(data.summary ?? "Analytics summary unavailable."));
        const bottlenecks = (data.bottlenecks as string[] | undefined) ?? [];
        if (bottlenecks.length > 0) lines.push(...bottlenecks.map((b) => `- ${b}`));
        const recs = (data.recommendations as string[] | undefined) ?? [];
        if (recs.length > 0) lines.push("Suggested next steps:", ...recs.slice(0, 3).map((r) => `- ${r}`));
        break;
      }
      default:
        lines.push(`Completed ${result.tool}.`);
    }
  });
  void state.context;
  return lines.join("\n").slice(0, 6000);
}

async function composeResponse(state: CopilotGraphState): Promise<string> {
  const fallback = formatResponse(state);
  const provider = getLLMProvider();
  if (provider.name === "mock" || state.plan.length === 0) return fallback;
  try {
    const res = await provider.generate(
      [
        {
          role: "system",
          content: `${UNTRUSTED_DATA_GUARD} Rewrite the provided verified draft response for a recruiter. Do not add facts, numbers or claims not present in the draft. Be concise and keep all IDs and approval instructions. Return JSON {"response": string}.`,
        },
        {
          role: "user",
          content: `Verified draft response:\n${fallback}`,
        },
      ],
      {
        schema: (await import("zod")).z.object({ response: (await import("zod")).z.string().min(1).max(6000) }),
        fallback: { response: fallback },
        temperature: 0.2,
        maxTokens: 1000,
        schemaHint: `{"response": string}`,
      },
    );
    return res.data.response || fallback;
  } catch {
    return fallback;
  }
}

export function createCopilotGraph(checkpointer?: unknown) {
  const graph = new StateGraph(CopilotStateAnnotation)
    .addNode("understand", async (state: CopilotGraphState) => ({
      intent: classifyIntent(state.userMessage, state.context, state.memory),
    }))
    .addNode("plan", async (state: CopilotGraphState) => ({
      plan: buildPlan(state),
    }))
    .addNode("execute", async (state: CopilotGraphState, config?: Config) => {
      const toolContext = config?.configurable?.toolContext;
      if (!toolContext) return { toolResults: [], updatedMemory: state.memory, approvals: [] };
      const plan = state.plan.slice(0, 8);
      const results: CopilotGraphState["toolResults"] = [];
      for (const call of plan) {
        const res = await executeTool(toolContext, call.tool, call.args);
        results.push({ tool: call.tool, ok: res.ok, data: res.data, error: res.error, latencyMs: res.latencyMs });
      }
      const { updatedMemory, approvals } = updateMemory(state.memory, plan, results);
      return { toolResults: results, updatedMemory, approvals };
    })
    .addNode("respond", async (state: CopilotGraphState) => ({
      response: await composeResponse(state),
    }))
    .addEdge(START, "understand")
    .addEdge("understand", "plan")
    .addEdge("plan", "execute")
    .addEdge("execute", "respond")
    .addEdge("respond", END);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return graph.compile({ checkpointer: checkpointer as any });
}

export type CopilotToolSummary = ToolSummary;
export type { CopilotGraphState, CopilotMemory, ApprovalSummary };
