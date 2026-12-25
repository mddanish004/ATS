# Implementation Plan — Agentic ATS

Source of truth: `PRD_v1.2_NextJS.md` (v1.2, Next.js / Vercel / R2).

## 1. Environment Inspection Summary

| Item | State observed |
|---|---|
| Runtime | Node.js 22.23.4, npm 10.9.9 |
| Repo | Empty GitHub repo `mddanish004/ATS` (main) |
| Neon | Project `lucky-frog-14052197` ("ATS", aws-ap-southeast-1), `dev` branch `br-red-dream-b32yjj3x` created, Neon Auth (better-auth) provisioned |
| Database role | `neondb_owner` for migrations only; `ats_app` (NOBYPASSRLS, login) created for runtime |
| Vercel | Account connected (Hobby), team `team_ulUOozES5Lu0fY1Ick3D545Z`; project not yet created |
| Cloudflare R2 / Workers AI | No credentials present in environment → `StorageProvider` falls back to a signed local filesystem driver for dev/tests; R2 implementation is complete and activates when R2 env is configured |
| Groq | No API key present → `LLMProvider` uses a deterministic `MockLLMProvider` until `GROQ_API_KEY` is configured; Groq provider is implemented |
| Google / SMTP | No credentials; optional integrations disabled and app remains fully functional |
| GitHub auth | GitHub MCP connected (`mddanish004`); git push via askpass token |

No platform values were invented. Missing third-party secrets (Groq, R2, Workers AI, Google OAuth, SMTP) are
documented in `.env.example` and surfaced in the UI as "Not configured".

## 2. Feature Dependency Graph

```text
Phase 0  Platform/config/health
   │
Phase 1  Schema + migrations + RLS + seed
   │
Phase 2  Neon Auth session + RBAC + organizations + invitations
   │
Phase 3  Core ATS services + REST API (jobs, candidates, applications, pipeline)
   │
Phase 4  Candidate portal + resume upload (presigned) + parsing workflow
   │
Phase 5  AI providers (Groq/mock, embeddings), matching engine, screening, JD intelligence
   │
Phase 6  Agent tool registry + LangGraph Copilot
   │
Phase 7  Outbox + Vercel Workflows + approvals + communication/scheduling agents
   │
Phase 8  Integrations (Gmail/SMTP/Calendar/Drive) + analytics + AI reports
   │
Phase 9  Dashboard & portal UI polish, dark mode, responsive
   │
Phase 10 Automated tests (unit, API/RLS, agent, component, Playwright) + docs
```

## 3. Module Boundaries

```text
src/app/                 Routes only. Server Components fetch via services; route handlers validate and delegate.
src/components/          UI primitives + shared layout components (no business logic).
src/features/            Feature UI (jobs, candidates, pipeline, interviews, copilot, approvals, analytics, portal).
src/server/services/     Business rules, transactions, authorization-aware queries. Imports "server-only".
src/server/auth/         Session resolution (Neon Auth), staff/candidate guards, RBAC, CSRF origin check.
src/server/api/          Error envelope, request-id, Zod parsing, API handler wrapper.
src/server/db/           pg pool, tenant transaction helpers, Drizzle schema access.
src/db/                  Drizzle schema definitions + relations.
src/agents/              One folder per agent: schemas, prompts, run functions, typed tools.
src/lib/ai/              LLMProvider + EmbeddingProvider interfaces, Groq/Cloudflare/Mock implementations.
src/lib/storage/         StorageProvider interface, R2 (AWS SDK v3) + Local signed driver.
src/lib/email/           EmailProvider (Gmail OAuth, SMTP, dev log) + template rendering.
src/lib/calendar/        CalendarProvider (Google Calendar, dev log).
src/workflows/           Vercel Workflows ("use workflow" / "use step") + step modules.
src/lib/                 env, crypto (token encryption/hashing), ids, formatting, utils.
migrations/              SQL migrations (Drizzle generated + hand-written RLS/grants).
scripts/                 migrate, seed, verify-rls, generate-keys.
tests/                   Vitest unit/integration/agent/component tests + Playwright e2e.
docs/                    Plan, decisions, architecture, database, API, agents, security, testing, deployment.
```

## 4. Database Relationships (ERD summary)

- `organizations` 1─* `users`, `candidates`, `jobs`, `email_templates`, `integrations`, `invitations`
- `candidates` 1─* `applications`, `resume_documents`, `candidate_experiences`, `candidate_education`, `candidate_skills`, `candidate_job_matches`, `document_embeddings`
- `jobs` 1─* `applications`, `candidate_job_matches`
- `applications` 1─* `application_stage_history`, `interviews`, `communications`, `candidate_job_matches`
- `interviews` 1─* `interview_feedback`
- `workflows` 1─* `workflow_steps`, `approval_requests`; 1─1 `workflow_id` on `agent_executions`
- `copilot_conversations` 1─* `copilot_messages`
- Every org-owned row carries `organization_id`; composite FKs `(organization_id, parent_id)` prevent cross-tenant references.
- RLS enabled on all tenant tables via `app.org_id` GUC; public job reads gated by `app.public`; candidate own-data reads gated by `app.auth_user_id`.

## 5. API Contracts (summary)

- Base: `/api/v1`, JSON. Error shape: `{ error: { code, message, details, request_id } }`.
- Success shape: `{ data, meta? }` with `request_id`.
- Auth: `/api/auth/[...path]` proxied by Neon Auth SDK (no custom password handling).
- Every `/api/v1` handler resolves session from cookies, checks verified email, checks local `is_active`,
  enforces role permission and `organization_id` scope. Mutations check `Origin`.
- Pagination: `page` (1+), `pageSize` (1..100), `sort`, `order`; list meta `{ page, pageSize, total, totalPages }`.
- Full endpoint list implemented from PRD §12.1–12.10 plus `/api/health`, `/api/cron/daily`, `/api/storage/local/*`.

## 6. Tool Permissions (agent tools)

All agent tools are typed server functions that receive `ToolContext` (derived server-side from session, never
from LLM arguments): `organizationId`, `userId`, `role`, `authUserId`, `requestId`. Each tool:

1. Validates args with Zod.
2. Enforces role permission + org ownership inside a tenant transaction.
3. Records an `agent_executions`/audit entry when consequential.
4. Returns IDs and structured summaries only — never raw resume text into workflow logs.

External actions (send email, create calendar event, change stage, publish job, share document) are never
executed directly from agent output. Agents create an `approval_requests` row with a canonical payload hash;
execution happens only through the approval endpoint after status/hash/expiry checks and an idempotent
execution step.

## 7. Environment Requirements

See `.env.example`. Required for runtime: `APP_URL`, `DATABASE_URL` (ats_app pooled), `NEON_AUTH_BASE_URL`,
`NEON_AUTH_COOKIE_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`. Optional providers activate when their env group
is present: Groq (`GROQ_API_KEY`, `GROQ_MODEL`), Cloudflare (`R2_*`, `CLOUDFLARE_API_TOKEN`), Google OAuth,
SMTP. `DATABASE_URL_UNPOOLED` is migration/seed-only.

## 8. Phased Checklist

- [x] Phase 0: Next.js 16 scaffold under `src/`, env validation, health endpoint, docs, git setup.
- [x] Phase 1: Drizzle schema, migrations, RLS policies + grants, seed (org, 8 users, 5 jobs, 15 candidates,
      applications across stages, interviews, feedback, messages, workflows, approvals, notifications).
- [x] Phase 2: Auth server, proxy, RBAC guards, org creation, invitations, candidate profile, X-Organization-Id.
- [x] Phase 3: Jobs, candidates, applications, pipeline transitions, timeline, audit + outbox.
- [x] Phase 4: Candidate portal routes, presigned upload flow, PDF/DOCX extraction, parsing workflow.
- [x] Phase 5: LLM providers, embeddings (Cloudflare + deterministic fallback), matching engine with weights,
      resume/JD/matching/screening agents.
- [x] Phase 6: Tool registry + LangGraph Copilot + SSE streaming + execution tracking.
- [x] Phase 7: Outbox dispatcher, Vercel Workflows, approvals with hash/expiry/single-use, communication and
      scheduling agents, follow-up cron.
- [x] Phase 8: Integrations service + OAuth state, Gmail/SMTP/Calendar providers, analytics + AI insights.
- [x] Phase 9: Full dashboard UI + approval center + copilot UI + portal UI.
- [x] Phase 10: Vitest, integration/RLS tests, Playwright E2E, README + docs, production config, deploy.

## 9. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Next.js 16 breaking changes (async params, proxy.ts, cacheComponents) | Read bundled docs; disable cacheComponents for straightforward dynamic pages; always `await params/searchParams/cookies` |
| Vercel Workflow steps must be idempotent and inputs serializable | Pass IDs only; persist step state; idempotency table for external actions; local workflows tested |
| Pooled connections leak tenant GUC | `set_config(..., true)` inside every transaction; tests verify context does not leak |
| RLS bypass by app role | `ats_app` NOBYPASSRLS; tests connect as `ats_app` directly via SQL |
| Missing Groq/R2 credentials | Provider interfaces with deterministic local fallbacks; no fabricated values; UI shows not-configured state |
| AI prompt injection via resume/JD | Treat documents as untrusted content, delimited and explicitly not instructions; Zod schemas; approval gating |
| Hobby Vercel limits | Documented; dev/demo only; cron tolerant to imprecise timing; all steps < 300 s |
| PDF parsing of image-only files | Detect empty text, mark `unreadable`, surface to recruiter; no OCR claim |


## 10. Completion Status (this environment)

- All phases above were implemented and committed in phases.
- Verified: `npm run typecheck`, `npm run lint` (0 errors, 5 advisory warnings), `npm test` (9 files, 49 tests),
  `npm run build`, `npm run db:migrate`, `npm run db:setup-langgraph`, `npm run db:seed` (idempotent rerun),
  and Playwright Chromium E2E specs (session, tenant isolation, full core journey) against `next start`.
- Not configured in this environment (external credentials absent): live Groq, Cloudflare R2 + Workers AI,
  Google OAuth (Gmail/Calendar/Drive), SMTP. Deterministic mock/local providers are active instead; no live
  provider behavior is claimed.
- Vercel deployment was not performed from this environment; procedure is in `docs/DEPLOYMENT.md` and README.
