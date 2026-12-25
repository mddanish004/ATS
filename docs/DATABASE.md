# Database

Drizzle schema: `src/db/schema.ts`. Migrations: `migrations/0000_init.sql` through `0006_agent_output_data.sql`. Runtime connects as `ats_app` (NOBYPASSRLS). Migrations/seed use direct owner connection (`DATABASE_URL_UNPOOLED`).

## Tables

| PRD section | Tables |
|---|---|
| 11.1–11.4 | `organizations`, `users`, `candidates`, `jobs` |
| 11.5–11.10 | `applications`, `resume_documents`, `candidate_experiences`, `candidate_education`, `candidate_skills`, `application_stage_history` |
| 11.11–11.16 | `candidate_job_matches`, `interviews`, `interview_feedback`, `communications`, `email_templates`, `integrations` |
| 11.17–11.24 | `agent_executions`, `workflows`, `workflow_steps`, `approval_requests`, `notifications`, `audit_logs`, `copilot_conversations`, `copilot_messages` |
| 11.25 | `document_embeddings` with `vector(768)` (`@cf/baai/bge-base-en-v1.5` / local 768-dim) |
| 11.26–11.27 | `invitations`, `outbox_events` |
| Supporting | `idempotency_keys`, `rate_limits`, `interview_kits`, `interview_summaries` (added migration 0004), `agent_executions.output_data` (migration 0006) |
| LangGraph | `langgraph.checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `checkpoint_migrations` (created by `scripts/setup-langgraph.ts`) |

All primary keys are UUID (`gen_random_uuid()`). `organization_id` exists on every tenant-owned row. Tenant tables have composite FKs `(organization_id, parent_id)` referencing parent `(organization_id, id)` unique constraints, preventing cross-tenant parent references. `resume_documents`/`applications` etc. delete appropriately on candidate deletion; `communications.application_id` is set null on application delete.

Timestamps are `timestamptz` in UTC. `auth_user_id` columns hold Neon Auth user IDs; there are **no** foreign keys into `neon_auth` and migrations never alter that schema.

## Partial unique and indexes

- `applications_active_pair_uq`: one active/hired application per `(organization_id, candidate_id, job_id)` where status in (`active`,`hired`).
- Unique `(organization_id, auth_user_id)` and `(organization_id, email)` on `users`.
- Unique `(organization_id, auth_user_id)` on `candidates` (nullable — multiple nulls allowed for sourced candidates).
- Unique `(organization_id, application_id)` on `candidate_job_matches` (upsert per application), unique `jobs.slug`.
- Composite and single-column indexes on stage, job, candidate, time columns and outbox unpublished index.

## RLS model

Enabled on all tenant tables (`migrations/0001_security.sql` + `0005_interview_tables_rls.sql`).

- `app.org_id` GUC (`set_config('app.org_id', id, true)`) scopes every tenant table via `tenant_isolation` policy for ALL commands. Context is transaction-local so pooled connections don't leak (tested).
- `organizations`: tenant read (`id = app.current_org_id()`), public read (`app.public_read()`), member/candidate read via `SECURITY DEFINER` boolean helpers `app.is_active_member(id)` / `app.is_candidate_member(id)`, insert allowed for authenticated session (`app.current_auth_user_id() IS NOT NULL`), update requires org match. `createOrganization` generates the org UUID client-side, sets `app.org_id` to it and enables public read inside its transaction so `INSERT ... RETURNING` is visible.
- `users`: tenant isolation + `users_self_read` (`auth_user_id = app.current_auth_user_id()`) for membership resolution.
- `candidates`: tenant isolation + `candidates_self_read` (own auth user).
- `jobs`: tenant isolation + `jobs_public_read` (`app.public_read()` AND status `published` AND not deleted).
- `applications`, `resume_documents`, `candidate_experiences/education/skills`, `interviews`, `communications`: tenant isolation + candidate-self SELECT policies using SECURITY DEFINER helpers `app.owns_candidate`, `app.owns_application`, `app.owns_interview`. `candidate_job_matches` has no candidate policy (candidates never see AI assessments).
- `invitations`: tenant isolation + token lookup policy (`token_hash = app.current_invite_hash()`), where the server sets `app.invite_token_hash` transaction-locally.
- `audit_logs`: SELECT + INSERT policies only; `ats_app` has only SELECT/INSERT grants (no UPDATE/DELETE/TRUNCATE).
- `outbox_events` and `rate_limits`: no tenant filter (dispatch across tenants / global counters); outbox rows hold identifiers only.
- `idempotency_keys`: org match, system_access, or null org.
- `organizations` SELECT also allows `app.system_access()` for trusted cron enumeration.

Helper functions live in schema `app`, are SECURITY DEFINER with fixed `search_path`, revoke PUBLIC execute and grant only `ats_app`.

## Roles & grants

- `neondb_owner` — migrations/seed/setup scripts only; direct URL used by scripts; never placed in Vercel runtime env.
- `ats_app` — LOGIN, NOBYPASSRLS, no superuser; CONNECT + USAGE on `public`, SELECT/INSERT/UPDATE/DELETE on all public tables (except append-only `audit_logs`), EXECUTE on `app` helpers, USAGE + CRUD on `langgraph` schema after setup. `public` schema CREATE revoked.

`migrations/0001_security.sql` verifies `ats_app` does not have BYPASSRLS/SUPERUSER and raises if found.

## Migrations workflow

1. Edit `src/db/schema.ts`.
2. `npm run db:generate -- --name <change>` (drizzle-kit generates SQL + journal entry).
3. Add RLS/grants in a follow-up custom migration if new tables were introduced; append the entry to `migrations/meta/_journal.json` (or generate an empty custom migration via drizzle-kit) and apply grants to `ats_app`.
4. `npm run db:migrate` (uses `DATABASE_URL_UNPOOLED`); `npm run db:setup-langgraph` for checkpoint tables.
5. Never write to `neon_auth`.

## Seed data

`scripts/seed.ts` — deterministic UUIDs derived from SHA-256 of stable keys, upserts by primary key; creates identities via Neon Auth REST API (`/sign-up/email` then `/sign-in/email` fallback with `Origin: APP_URL`), uploads synthetic DOCX/PDF resumes to the configured storage provider, builds parsed profiles/experiences/education/skills, 25 applications across all stages, matches via the deterministic engine, 7 interviews + feedback + summaries, email templates, acknowledgement communications, notifications, sample workflows/steps/agent executions, and 2 pending approvals. Refuses `VERCEL_ENV=production`, requires `SEED_PASSWORD`. Idempotent reruns return the same counts.

`scripts/reset-dev-db.ts` (`CONFIRM_DEV_RESET=1 npm run db:reset`) truncates public tables + `langgraph` checkpoints and deletes local dev storage; never touches `neon_auth`; refuses production.
