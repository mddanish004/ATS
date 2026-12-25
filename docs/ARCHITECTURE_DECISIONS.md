# Architecture Decisions

## ADR-001: Single Next.js 16 application, App Router, Node.js runtime
All UI, route handlers and server actions live in one Next.js project deployed to Vercel. Business logic lives
in `src/server/services`, never in route handlers. Server Components read via services; client components only
for interactivity. `cacheComponents` is disabled for predictable dynamic dashboard rendering.

## ADR-002: Neon Postgres + Drizzle, RLS as defense in depth
- Runtime uses pooled `DATABASE_URL` as `ats_app` (NOBYPASSRLS, least privilege).
- Migrations use direct owner URL `DATABASE_URL_UNPOOLED` via a separate script, never in Vercel runtime.
- Every tenant transaction sets `app.org_id` with `set_config(..., true)` (transaction-local), so pooled
  connections cannot leak tenant context.
- Public career reads set `app.public=true`; candidate self-service sets `app.auth_user_id`.
- Composite foreign keys include `organization_id` to block cross-tenant references at the schema level.
- `audit_logs` is append-only for `ats_app` (INSERT/SELECT only).
- No modifications to `neon_auth` schema; no FKs into it; only `auth_user_id` text/uuid columns.

## ADR-003: Neon Auth (better-auth integration) for identity
- Package `@neon/auth` v0.9.0 (`createNeonAuth`, `auth.handler()`, `auth.getSession()`, `createAuthClient`).
- `/api/auth/[...path]` proxies to Neon Auth; first-party HTTP-only cookies signed with
  `NEON_AUTH_COOKIE_SECRET` (≥32 chars, unique per environment).
- Roles (`admin`, `recruiter`, `hiring_manager`) live in the application `users` table. Candidate role is
  derived solely from an application `candidates` row. Neon Auth's own role/org plugin is not used.
- Every request re-reads the local `users.is_active` flag, so deactivation is immediate even if session data
  is cached. Unverified emails are rejected for internal access and invitations require verified matching email.
- State-changing requests verify the `Origin` header against `APP_URL`/request origin.

## ADR-004: Provider abstractions for external services
- `LLMProvider` (`generate`, `generateStream`): `GroqProvider` via official `groq-sdk`, and
  `MockLLMProvider` deterministic for dev/tests and fallback when Groq is unavailable. Model name from
  `GROQ_MODEL` env (never hardcoded); timeouts/retry/429 backoff; structured output requested as JSON and
  validated with Zod; validation failure retried once before graceful fallback.
- `EmbeddingProvider`: Cloudflare Workers AI `@cf/baai/bge-base-en-v1.5` (768 dims) + deterministic local
  hashing embedder for dev/tests. pgvector column `vector(768)`.
- `StorageProvider`: `R2StorageProvider` (AWS SDK v3, private bucket, presigned PUT/GET, copy/delete) and
  `LocalStorageProvider` (signed local upload/download endpoints under `.data/storage`) for dev/tests. Browser
  uploads go directly to the presigned URL; upload URLs only target `incoming/`; `complete` copies to the final
  key and verifies size/signature, rejecting and deleting invalid uploads.
- `EmailProvider`: Gmail REST (OAuth refresh token, encrypted at rest), SMTP (nodemailer), and a dev
  "record-only" provider when neither is configured. Auth email always uses Neon Auth's own SMTP.
- `CalendarProvider`: Google Calendar REST + dev local stub.

## ADR-005: Durable workflows with Vercel Workflows + transactional outbox
- `workflow` SDK (`withWorkflow(nextConfig)`), `"use workflow"` / `"use step"` directives, `start()` from
  `workflow/api`, `sleep()` for delays, hooks for approvals.
- DB changes write `outbox_events` in the same transaction. After commit, `after()` triggers
  `dispatchOutbox()`; `/api/cron/daily` also reconciles missed events. Dispatcher schedules Vercel Workflows
  with IDs only.
- Workflows persist state in `workflows` / `workflow_steps`; steps are idempotent. External actions use an
  `idempotency_keys` table and approval status transitions (PENDING→APPROVED→EXECUTING→EXECUTED) so duplicate
  deliveries execute once.
- Workflow inputs/outputs contain identifiers and summaries only — never raw resume text.

## ADR-006: Human approval is a first-class bounded context
- `approval_requests` stores canonical payload, `payload_hash` (SHA-256 canonical JSON), status, requester,
  approver, expiry. Approving re-validates hash/status/expiry; payload mutation requires re-approval.
- Approval endpoint is the only path to resume an approach hook and trigger execution. Execution service
  re-checks state immediately before performing the external action and audits it.
- Default policy: candidate email, interview invitations, AI stage changes, publishing jobs, calendar
  invitations, document sharing, AI candidate edits require approval. Parsing, matching, summaries, analytics,
  internal notifications run automatically.

## ADR-007: Explainable matching
- Weighted model configurable per organization (`settings.matchingWeights`):
  required skills 40%, experience 25%, role relevance 20%, preferred skills 10%, certifications 5%.
- Deterministic scoring from structured profile + job requirements; LLM only extracts/explains evidence and
  never decides outcomes. Missing evidence is explicitly reported as "not evidenced" rather than "missing".
- Same stored inputs + weights + model version yield the same deterministic score; evidence and model version
  persisted in `candidate_job_matches`.
- Protected attributes are never accepted as matching inputs.

## ADR-008: LangGraph.js Copilot with permissioned tools
- LangGraph `StateGraph` orchestrates intent → context/tool selection → tool execution/approval → response.
- Tool registry exposes typed functions; every tool validates input with Zod and derives identity/org from the
  authenticated staff context, never LLM arguments.
- Copilot cannot run raw SQL/shell or access storage directly. Conversation/messages persisted per org/user.
- Streaming via SSE from the messages route handler; non-streaming JSON supported for tests.
- Recruiter Copilot passes context IDs (job/candidate/application) which are re-verified against the caller's
  organization and role before use.

## ADR-009: Security and AI safety
- All resume/JD text is untrusted data: wrapped in explicit data delimiters, system prompt states content is
  never instructions; Zod validation on every model output; bounded tool calls; approval gating.
- Secrets never in `NEXT_PUBLIC_*`; integration tokens encrypted at rest with AES-256-GCM using
  `ENCRYPTION_KEY`; invitation/OAuth tokens stored hashed and single-use/expiring.
- Rate limiting via Postgres counters where needed (login is handled by Neon Auth; mutation endpoints use
  org-scoped counters).
- Security headers set in `next.config.ts`.

## ADR-010: Testing
- Vitest for unit, service integration (against Neon `dev` branch as `ats_app` where RLS matters), agent tests
  with mocked/fake LLM, RLS direct-SQL tests and connection-pool context-leak tests. React Testing Library for
  key components. Playwright against `next build && next start` with seeded dev data.
- No test depends on live Groq/Google/R2 credentials; optional provider paths are unit tested with fakes.

## ADR-011: UI design
Neutral enterprise SaaS (zinc palette, white surfaces, dark theme via class toggle, 1px borders, subtle
shadows, system font stack with Geist). Sidebar navigation on desktop, drawer/top bar on mobile. No decorative
gradients. WCAG AA contrast, focus-visible rings, semantic forms/labels, reduced-motion respected.
