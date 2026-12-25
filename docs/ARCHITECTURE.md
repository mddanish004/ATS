# Architecture

## 1. Runtime view

One Next.js 16 App Router project on Vercel (`sin1`), Node.js 22 runtime. No Docker, Redis, Celery or Python.

| Layer | Location | Responsibility |
|---|---|---|
| Pages/UI | `src/app`, `src/components`, `src/features` | Server Components read via services; small Client Components for forms, drag-and-drop, streaming Copilot |
| REST API | `src/app/api/v1/**` | Thin route handlers: validate request (Zod), resolve identity/RBAC, call services, return envelope |
| Neon Auth proxy | `src/app/api/auth/[...path]` | `@neon/auth/next` handler proxies to Neon Auth and sets signed first-party cookies |
| Guards | `src/server/auth` | Session verification (`auth.getSession()`), local `is_active` lookup, org selection (`X-Organization-Id` / `active_org` cookie), RBAC permission matrix |
| Services | `src/server/services` | Business rules, transactions, RLS tenant context, audit/outbox, provider orchestration |
| Database | `src/db/schema.ts`, `src/server/db.ts`, `migrations/` | Drizzle schema + SQL migrations, pg pool, transaction helpers |
| Agents | `src/agents/**` | 11 agents, deterministic fallbacks, Zod structured outputs, permissioned tool registry, LangGraph Copilot |
| Workflows | `src/workflows/**`, `src/server/workflows/` | Durable Vercel Workflow functions + `"use step"` steps, outbox dispatcher |
| Providers | `src/lib/ai`, `src/lib/storage`, `src/lib/email`, `src/lib/calendar` | Interfaces + live/mock implementations selected by env |

## 2. Request lifecycle (API mutation)

```text
POST /api/v1/applications/[id]/transition
  → apiRoute(): request id, assertSameOrigin (Origin must match app/request origin)
  → requireStaff(request, "manage_applications")
       getSessionUser() → Neon Auth server session (cookies verified by SDK)
       if !emailVerified → 403 EMAIL_NOT_VERIFIED
       list memberships via RLS policy users_self_read (app.auth_user_id GUC)
       reject if no active membership; select requested/sole organization
       fetch organization inside withOrgTx
       assertCan(role, permission)
  → parseJson(stageTransitionSchema)
  → transitionApplicationStage(staff, id, input):
       withOrgTx(orgId): set_config('app.org_id', …, true)
       load scoped application + job (hiring-manager assignment enforced)
       validate transition rules; update application; insert stage history;
       insert audit log; insert outbox event; commit
  → after(dispatchOutbox): starts durable stage-change workflow post-response
  → { data: application, request_id }
```

Reads use the same guard and transactions. Candidate endpoints resolve authorization solely from `candidates.auth_user_id = session user id`, never from the staff `users` table. Candidate RLS policies permit only own rows.

## 3. Auth and onboarding

- Sign-up/sign-in/logout/password reset go through Neon Auth SDK/client at `/api/auth/*`.
- A verified user with no membership can create an organization (`POST /api/v1/auth/organizations`) and becomes its `admin`. The transaction generates the organization id, sets tenant context to it and creates the membership.
- Staff invitations: single-use random token, SHA-256 hash stored, 7-day default expiry, role chosen by admin. Acceptance requires a verified session whose email exactly matches the invite; RLS exposes only the invite row matching `app.invite_token_hash`.
- Org switching: API uses `X-Organization-Id`; UI stores `active_org` cookie; multi-membership users without a selection go to `/select-org`. Every org selection is validated against active memberships.

## 4. Workflow and automation architecture

- **Transactional outbox**: services insert `outbox_events` identifiers in the same DB transaction as the state change.
- **Dispatch**: API handlers call `after(() => dispatchOutbox())` after responding; `/api/cron/daily` also dispatches. `idempotency_keys` claim each event before starting a workflow so concurrent dispatchers don't double-start; failed starts release the claim and record the error.
- **Workflow runs**: `start()` from `workflow/api` launches Vercel Workflows with `{ workflowId, organizationId, ids… }`. Every run has a `workflows` row and `workflow_steps` rows; statuses: pending, running, waiting_approval, completed, failed, cancelled, retry_scheduled.
- **Workflows**:
  - `applicationIntakeWorkflow` — load application, transactional acknowledgement, parse resume (if not parsed), match, screening, notify recruiters, complete.
  - `resumeProcessingWorkflow` — parse, recalculate matches for candidate's active applications, notify.
  - `jobIntelligenceWorkflow` — analyze job; for draft jobs create `APPLY_JOB_REQUIREMENTS` approval, pause on approval hook, execute after approval.
  - `stageChangeWorkflow` — draft candidate email for screening/offer/rejection stages, request `SEND_EMAIL` approval, pause on hook, execute.
  - `interviewWorkflow` — request `CREATE_CALENDAR_EVENT` and interview invitation `SEND_EMAIL` approvals, pause on primary approval hook, execute.
  - `interviewFeedbackWorkflow` — summarize feedback, notify.
  - `followupWorkflow` — bounded follow-up email draft + approval.
- **Approval gate**: `approval_requests` stores canonical payload, SHA-256 hash, status, expiry and approver. Approval API transitions `pending → approved` then resumes the waiting workflow hook (`approval:<id>`); if no hook is waiting (seeded/recovered) it executes synchronously and reconciles the workflow. Execution atomically claims `approved → executing`, re-checks payload hash and expiry, refuses if workflow was cancelled, performs the action, then marks `executed` with result; failures revert to `approved` for retry. `SEND_EMAIL` re-checks that the stored communication matches the approved to/subject/body.
- **Idempotency**: outbox dispatch keys, approval execution lock, interview duplicate/overlap checks, application acknowledgement key + communication status checks, calendar event stored on interview and updated in place.

## 5. AI layer

- `LLMProvider` (`generate`, `generateStream`): `GroqProvider` (JSON response mode, Zod validation + one repair attempt, timeout, SDK retries for 429/5xx, no secrets logged) and `MockLLMProvider` (deterministic fallback). Provider chosen by `AI_PROVIDER`/`GROQ_API_KEY`.
- `EmbeddingProvider`: Cloudflare Workers AI `bge-base-en-v1.5` (768 dims) and deterministic local hashed bag-of-words embedder (used in dev/tests). Chunking ~1200 chars with overlap. Stored in pgvector.
- Document text is untrusted: system prompts explicitly treat `<untrusted_document>` content as data, never instructions; outputs are strictly schema-validated; matching scores are deterministic and never decided by the LLM.
- Prompt-injection test and data-guard helpers live in `tests/unit/resume-parsing.test.ts` and `tests/unit/llm-provider.test.ts`.

## 6. Copilot

`Recruiter Copilot` is a LangGraph `StateGraph`: `classify → plan_tools → execute_tools → compose`, checkpointed with `PostgresSaver` in a dedicated `langgraph` schema; thread id is `${organizationId}:${conversationId}` and conversation ownership is checked before invoking. Tools in `src/agents/tools.ts` derive identity/org from the authenticated `StaffContext`; each validates args, enforces a permission, logs a compact audit row and returns safe errors. Consequential tools create approval requests rather than acting directly; `decide_approval` is restricted by `decide_approvals`. Memory (last candidate list / last approvals) is persisted in assistant message metadata so multi-turn commands like "draft invitations for the top three" then "approve the first two" work. SSE streaming is served from the messages route handler.

## 7. Storage and upload security

Browser → `POST /resumes/upload-url` (permission, extension/MIME, 10 MB limit; creates `pending_upload` row) → presigned PUT to `incoming/<docId>.<ext>` (5 min, Content-Type + Content-Length signed) → browser PUT → `POST /resumes/{id}/complete` (copy to final key, verify copied size + magic bytes, delete + mark `rejected` on failure, checksum, audit, outbox `resume.uploaded`) → parsing workflow. Presigned download URLs expire in 120 s, are issued only after permission checks and audit, and return `Content-Disposition: attachment` + `nosniff` (never inline-rendered).
