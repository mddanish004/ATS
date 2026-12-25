# Agentic ATS

An Applicant Tracking System with an AI intelligence layer and human-approved workflow automation. Built as a single Next.js 16 (App Router) application with Neon Postgres + pgvector, Neon Auth, Cloudflare R2 storage, Vercel Workflows, Groq inference and LangGraph.js agents.

Source requirements: [`PRD_v1.2_NextJS.md`](./PRD_v1.2_NextJS.md).

## Status at a glance

| Area | Status |
|---|---|
| Core ATS (organizations, RBAC, jobs, candidates, applications pipeline, interviews, feedback) | Implemented, migrations + seed + UI + API |
| Candidate careers portal + candidate portal + direct resume upload | Implemented (R2 driver + signed local dev driver) |
| Resume parsing (PDF/DOCX extraction, structured extraction, embeddings, async workflow) | Implemented; deterministic extraction in mock mode, Groq when configured |
| Explainable candidate matching | Implemented (configurable weighted model, evidence + limitations) |
| 11 agents + tool registry + Recruiter Copilot (LangGraph, Postgres checkpointer, SSE) | Implemented |
| Durable workflows + transactional outbox + approvals + audit | Implemented (Vercel `workflow` SDK, approval hooks, hash/expiry/idempotency) |
| Analytics dashboard + AI insights + daily cron maintenance | Implemented |
| Gmail / Google Calendar / Google Drive / SMTP | Implemented behind providers and policy flags; **not connected** because no Google/SMTP credentials are present in this environment |
| Live Groq inference / Cloudflare Workers AI / R2 | **Not configured** in this environment — deterministic mock LLM/embeddings and signed local storage are active. Set the env vars to switch providers |
| Unit / integration / RLS / component tests | 49 passing with Vitest |
| Playwright E2E | Session, tenant isolation and full recruiter→candidate→copilot→approval→scheduling flow implemented and passing locally |
| Vercel deployment | Deployable by documented procedure; production secrets (R2, Groq, Workers AI, Google, SMTP) and Vercel domain/SMTP configuration are still required before real use |

See [Known limitations](#known-limitations) before using this with real candidate data.

## Architecture

```text
Browser
  ├─ Next.js App Router pages (Server Components + small Client Components)
  ├─ /api/auth/*  → Neon Auth proxy (first-party HTTP-only cookies)
  ├─ /api/v1/*    → REST route handlers → services → Postgres (ats_app + RLS)
  ├─ /api/storage/local/* → signed local storage driver (dev/test)
  └─ /api/cron/daily → CRON_SECRET-protected maintenance
                    │
             Service layer (src/server/services)
                    │
        ┌───────────┼──────────────┬───────────────────┐
        ▼           ▼              ▼                   ▼
  Neon Postgres   Vercel        LangGraph.js       Provider abstractions
  (pooled, RLS,   Workflows     Copilot +           LLM (Groq/Mock)
   pgvector)      + outbox      11 agents           Embeddings (Cloudflare/Local)
                 + approvals                        Storage (R2/Local)
                 + audit                            Email (Gmail/SMTP/DevSink)
                                                    Calendar (Google/Dev)
```

Key rules enforced throughout:

- Every `/api/v1` handler resolves identity from the Neon Auth session, checks the local `is_active` flag, enforces RBAC, checks `Origin` for mutations and scopes data to the `organization_id` inside a transaction with Postgres RLS (`app.org_id` GUC set via `set_config(..., true)`).
- AI output is validated with Zod. Match scores are deterministic and explainable; agents never reject or advance candidates.
- Consequential actions (candidate email, AI stage change, interview/calendar creation, job requirement changes, document sharing) create an `approval_requests` record bound to a canonical payload hash. Execution happens only after explicit approval, re-checks status/hash/expiry, and uses an atomic `approved → executing → executed` transition.
- Workflow steps persist step history and return identifiers/summaries only — never raw resume text.
- All LLM/embedding/external calls happen outside database transactions.

More detail: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), [docs/ARCHITECTURE_DECISIONS.md](./docs/ARCHITECTURE_DECISIONS.md), [docs/DATABASE.md](./docs/DATABASE.md), [docs/API.md](./docs/API.md), [docs/AGENTS.md](./docs/AGENTS.md), [docs/SECURITY.md](./docs/SECURITY.md).

## Tech stack (pinned)

Next.js `16.5.3`, React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4.3.3`, Drizzle ORM `0.45.4` + `drizzle-kit 0.31.11`, `pg 8.16.3`, `@neon/auth 0.9.0`, `workflow 5.13.2`, `@vercel/functions 4.0.8`, `groq-sdk 1.6.0`, `@langchain/langgraph 1.8.2` + `@langchain/langgraph-checkpoint-postgres 1.2.0`, `unpdf 1.3.0`, `mammoth 1.13.1`, AWS SDK v3 `3.1197.0`, `nodemailer 7.0.11`, Zod `4.6.7`, Vitest `4.0.15`, Playwright `1.57.0`. Node.js 22.

## Prerequisites

- Node.js 22 and npm
- A Neon project in Singapore (`aws-ap-southeast-1`) with a non-production `dev` branch
- Neon Auth enabled on the branch (Better Auth provider); do **not** enable the Neon Auth organization plugin
- A Cloudflare R2 private bucket + scoped S3 API token (for production/staging) and a Cloudflare API token with Workers AI permission
- A Groq API key for live AI inference
- Optional: Google OAuth client for Gmail/Calendar/Drive, SMTP credentials
- Vercel account and project

Without Groq/R2/Workers AI credentials the app remains fully functional in development: it uses a deterministic `MockLLMProvider`, local hashed embeddings and a signed local filesystem storage driver. The UI and `/api/health` show the active modes.

## Local setup

```bash
cp .env.example .env.local
# Fill in the values (see below). Never commit .env.local.

npm ci
npm run db:migrate             # owner/direct Neon URL (DATABASE_URL_UNPOOLED)
npm run db:setup-langgraph     # creates langgraph schema + grants to ats_app
npm run db:seed                # deterministic dev seed (refuses production)
npm run dev
```

Open http://localhost:3000. If port 3000 is in use Next picks another port; if so update `APP_URL` in `.env.local` to match the port so signed local storage URLs point to the running server.

### Environment variables

All variables are documented in [`.env.example`](./.env.example). Required for runtime:

- `APP_URL` — public base URL of the app (no trailing slash)
- `DATABASE_URL` — pooled Neon URL for the least-privileged **`ats_app`** role (`NOBYPASSRLS`). Never use the owner role at runtime.
- `NEON_AUTH_BASE_URL` — Neon Auth base URL from the Neon console
- `NEON_AUTH_COOKIE_SECRET` — 32+ characters, unique per environment (`openssl rand -hex 32`)
- `ENCRYPTION_KEY` — base64 32 bytes (`openssl rand -base64 32`)
- `CRON_SECRET` — 16+ characters (`openssl rand -hex 32`)

Migration/seed-only (do **not** set in Vercel runtime):

- `DATABASE_URL_UNPOOLED` — direct owner connection used by `db:migrate`, `db:seed`, `db:setup-langgraph`, `db:reset`

Dev-only:

- `SEED_PASSWORD` — password for seeded development accounts (8+ chars)
- `DEV_ASSUME_EMAIL_VERIFIED=true` — lets seeded `@acme.test` accounts work when the shared Neon Auth email sender cannot deliver to `.test` addresses. **Rejected when `VERCEL_ENV=production`.** Must be `false` in production where Neon Auth SMTP is configured.

AI / storage / integration variables:

- `AI_PROVIDER` (`auto|groq|mock`), `GROQ_API_KEY`, `GROQ_MODEL` — `auto` uses Groq when a key+model are present, otherwise mock.
- `EMBEDDING_PROVIDER` (`auto|cloudflare|local`), `CLOUDFLARE_API_TOKEN`, `R2_ACCOUNT_ID`, `EMBEDDING_MODEL=@cf/baai/bge-base-en-v1.5`, `EMBEDDING_DIMENSION=768`.
- `STORAGE_DRIVER` (`auto|r2|local`), `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` — `auto` selects R2 when the three R2 values exist, else signed local storage under `.data/storage`. Never point development at the production bucket; R2 is not branched by Neon.
- `GMAIL_ENABLED`, `GOOGLE_CALENDAR_ENABLED`, `GOOGLE_DRIVE_ENABLED` (all default `false`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` — application email fallback; auth emails use Neon Auth's own SMTP configuration, not these.

### Seeded development accounts

`npm run db:seed` is deterministic and idempotent. It creates **Acme Technologies**, 5 staff memberships, 15 synthetic candidates (3 with candidate login accounts), 5 published jobs, 25 applications across every stage, matches, interviews/feedback/summaries, communications, email templates, notifications, sample workflows/agent executions, and two pending approvals.

Password for every seeded account is `SEED_PASSWORD` from `.env.local`. Never use these accounts in production.

| Email | Role |
|---|---|
| `admin@acme.test` | HR Administrator |
| `recruiter@acme.test`, `recruiter2@acme.test` | Recruiters |
| `manager@acme.test`, `manager2@acme.test` | Hiring Managers |
| `candidate@acme.test`, `candidate2@acme.test`, `candidate3@acme.test` | Candidates |

URLs: `/login` (staff), `/candidate/login`, `/careers` (public portal), `/onboarding` (create organization), `/invite/[token]`.

## Neon setup (Singapore)

1. Create a Neon project in `aws-ap-southeast-1` (Singapore); create a `dev` branch distinct from production.
2. Provision Neon Auth on the branch with the **Better Auth** provider. Do not use Neon Auth's organization plugin or role field for ATS authorization.
3. Create the runtime role (as owner):
   ```sql
   CREATE ROLE ats_app LOGIN PASSWORD '<strong-password>';
   ALTER ROLE ats_app NOBYPASSRLS;
   GRANT CONNECT ON DATABASE neondb TO ats_app;
   GRANT USAGE ON SCHEMA public TO ats_app;
   ```
   `migrations/0001_security.sql` enables RLS, creates policies and grants table privileges to `ats_app` (`audit_logs` is append-only). `npm run db:migrate` applies everything with `DATABASE_URL_UNPOOLED`.
4. Use pooled `DATABASE_URL` as `ats_app`; Neon's transaction pooling is safe because tenant context uses `set_config(..., true)` inside each transaction.
5. Configure Neon Auth trusted domains for every deployment URL and localhost, and configure custom SMTP in Neon Auth for verification/password-reset emails before production. For local `.test` accounts, use `DEV_ASSUME_EMAIL_VERIFIED=true` only in development.

## Cloudflare R2 and Workers AI

1. Create one **private** R2 bucket per environment (e.g. `ats-documents-dev`, `ats-documents-prod`); disable public `r2.dev` access.
2. Create an R2 API token scoped to that bucket (Object Read & Write). Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
3. Apply CORS from [`infrastructure/r2-cors.json`](./infrastructure/r2-cors.json), replacing origins with your app origins. Only `PUT`/`GET` and `Content-Type` are allowed.
4. Add a lifecycle rule deleting `incoming/` objects after 1 day (abandoned direct uploads). The daily cron also cleans pending upload rows older than 24 h.
5. Browser uploads go directly to R2 via a presigned PUT to `incoming/<docId>.<ext>` (5 min, content type and length signed). `POST /api/v1/resumes/{id}/complete` copies to the final key, verifies the copied object's size and magic bytes (PDF `%PDF-`, DOCX ZIP + `word/`), deletes invalid objects and rejects them.
6. For Workers AI embeddings, create a Cloudflare API token with Workers AI read/run permission and set `CLOUDFLARE_API_TOKEN` (+ `R2_ACCOUNT_ID`). Model `@cf/baai/bge-base-en-v1.5` produces 768-dim vectors stored in `document_embeddings.embedding vector(768)`.

## Groq configuration

Set `GROQ_API_KEY` and `GROQ_MODEL` (the model name comes from env; there is no hardcoded model fallback). `AI_PROVIDER=auto` uses Groq when configured. Groq failures/429s fall back to deterministic extraction/summaries so the ATS stays usable. All model output is parsed as JSON and validated with Zod; validation failures are retried once before fallback.

## Optional Google and SMTP integrations

- **Google OAuth**: create an OAuth 2.0 client with redirect URI `${APP_URL}/api/v1/integrations/google/callback`. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` and explicitly enable each service with `GMAIL_ENABLED=true`, `GOOGLE_CALENDAR_ENABLED=true` and/or `GOOGLE_DRIVE_ENABLED=true`. Nothing is enabled silently.
- Admin users connect/disconnect from `/integrations`. OAuth state is HMAC-signed, single-use (nonce consumed in `idempotency_keys`) and expires in 10 minutes. Tokens are encrypted at rest with AES-256-GCM.
- **SMTP**: configure per organization from `/integrations` (credentials encrypted at rest) or via `SMTP_*` env vars. Without either, email uses the record-only `dev-sink` provider and the UI shows a warning — approved emails are not delivered externally.
- The app works fully without any Google integration; dev calendar provider supplies weekday hours for availability.

## Database commands

```bash
npm run db:generate            # generate Drizzle SQL migration after schema changes
npm run db:migrate             # apply migrations with DATABASE_URL_UNPOOLED
npm run db:setup-langgraph     # create langgraph checkpoint tables + grants
npm run db:seed                # deterministic dev seed (refuses VERCEL_ENV=production)
CONFIRM_DEV_RESET=1 npm run db:reset  # destructive dev truncate + local storage cleanup
```

Never edit the `neon_auth` schema. `migrations/` is the only schema source of truth. See [docs/DATABASE.md](./docs/DATABASE.md).

## Tests

```bash
npm run typecheck
npm run lint
npm test                       # Vitest: 49 tests across unit, integration/RLS, component
```

Playwright E2E (requires the app running with seeded dev data):

```bash
npm run build && npm run start -- -p 3001
E2E_BASE_URL=http://localhost:3001 npx playwright test
```

- `tests/e2e/session.spec.ts` — sign in/reload/sign out, immediate deactivation, seeded credentials.
- `tests/e2e/tenant-isolation.spec.ts` — second organization cannot read/mutate Acme records; forged `X-Organization-Id` rejected.
- `tests/e2e/core-flow.spec.ts` — recruiter creates/publishes job with AI draft → candidate logs in, uploads resume, applies → recruiter screens/recalculates match/moves stage → Copilot finds candidates, drafts invitations, approvals execute → interview availability, scheduling, approval-gated calendar event.

`playwright.config.ts` uses system `/usr/bin/google-chrome` when present; otherwise install Chromium with `npx playwright install chromium`. WebKit is not installed in this environment; the session spec is Chromium-only here (manual Safari/WebKit verification is still recommended).

## Vercel deployment

1. Import the GitHub repository into Vercel (Node 22, framework Next.js). Region is set to `sin1` in `vercel.json`.
2. Set production/preview environment variables **separately**:
   - Runtime: `APP_URL`, `DATABASE_URL` (pooled `ats_app` on the appropriate branch), `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`, `R2_*`, `CLOUDFLARE_API_TOKEN`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION`, `GROQ_API_KEY`, `GROQ_MODEL`, optional Google/SMTP variables. **Do not set `DATABASE_URL_UNPOOLED` in Vercel runtime.**
   - Preview deployments should use a separate Neon branch and separate R2 development bucket, and should not set `DEV_ASSUME_EMAIL_VERIFIED` unless testing with seeded accounts.
3. Run migrations as a deliberate release step from a machine/CI with `DATABASE_URL_UNPOOLED` pointing at the target branch:
   ```bash
   npm run db:migrate
   npm run db:setup-langgraph
   # only for the development branch:
   npm run db:seed
   ```
4. Add the deployment URLs (production + preview) to Neon Auth trusted domains and configure custom SMTP for Neon Auth emails. Remove `DEV_ASSUME_EMAIL_VERIFIED` (must be false/unset in production).
5. `vercel.json` schedules `GET /api/cron/daily` once a day (`0 2 * * *`). Vercel Hobby cron timing is imprecise and limited to once per day; the route requires `Authorization: Bearer $CRON_SECRET`. For commercial use, move to an appropriate paid Vercel plan; Hobby is for non-commercial use only.
6. Verify `/api/health` reports `database: ok`, `auth: configured` and the intended `llm` / `embeddings` / `storage` modes. Sign in, create a test job, and check that `/api/cron/daily` returns 401 without the secret and 200 with it.

Backup/restore: use Neon's branch history/snapshots for Postgres plus a documented `pg_dump`; export R2 objects with `rclone` (R2 is not backed up by Neon branches). Test a restore before relying on it. See [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md).

## URLs

- `/` — landing
- `/careers`, `/careers/jobs`, `/careers/jobs/[slug]` — public careers portal + apply flow
- `/candidate/login`, `/candidate/register`, `/candidate/dashboard`, `/candidate/applications`, `/candidate/profile` — candidate portal
- `/login`, `/register`, `/onboarding`, `/select-org`, `/invite/[token]` — staff auth and organization setup
- `/dashboard`, `/jobs`, `/jobs/new`, `/jobs/[id]`, `/candidates`, `/candidates/new`, `/candidates/[id]`, `/applications`, `/interviews`, `/interviews/new`, `/interviews/[id]`, `/copilot`, `/approvals`, `/automations`, `/automations/[id]`, `/analytics`, `/integrations`, `/settings`, `/notifications` — staff workspace
- `/api/auth/*` — Neon Auth proxy; `/api/v1/*` — REST API; `/api/health`; `/api/cron/daily`; `/api/storage/local/*` (dev storage driver)

## Known limitations

- **No live AI/R2/Google/SMTP credentials were provided in this environment.** The app runs with the mock LLM, local embeddings, signed local storage and dev-sink email. Set env vars to switch to live providers. No claim of live Groq/R2/Google delivery is made.
- **Vercel not deployed from this environment** (no Vercel token was available to the agent); deployment is documented above. The Hobby plan is non-commercial only.
- Local filesystem storage is a development/test driver; on Vercel, function request bodies are limited to 4.5 MB, so production uploads must use R2 direct uploads.
- Image-only/scanned PDFs are reported as `unreadable` (no OCR in MVP).
- Candidate document sharing execution returns a short-lived URL (120 s) and marks the share communication as sent by provider `share-link`; it does not email the recipient outside an approval action. Document the share link manually if needed.
- Google Drive connection is implemented as an OAuth integration flag; document backup to Drive is not automated in the MVP.
- Workflow hooks wait for approval; approval centre reconciliation handles seeded/recovered approvals synchronously. Expired approvals are cancelled by the daily cron/expiry path.
- LangGraph checkpoint tables are reached only via the service and are not RLS-protected (ownership is enforced by conversation/org scoping in the service).
- No malware scanning for uploads; add an external scanning service before production. Files are served as attachments with `nosniff` and never rendered inline.
- Data-residency note: with Neon/Vercel in Singapore, Cloudflare R2 and Groq, candidate data leaves India. Review DPDP Act obligations and each provider's data-use settings before production.
- `.test` accounts rely on `DEV_ASSUME_EMAIL_VERIFIED=true` in development; production requires real Neon Auth email verification with custom SMTP.

## Troubleshooting

- **Neon Auth `MISSING_ORIGIN`** when calling Neon Auth directly (seed script): send an `Origin` header equal to `APP_URL`; browsers send it automatically for same-origin requests.
- **Seeded login says account exists / sign-in fails**: the dev seed password changed or accounts exist from another branch; use a fresh dev branch or run `CONFIRM_DEV_RESET=1 npm run db:reset && npm run db:seed` (does not delete Neon Auth identities; use a fresh branch if identities conflict).
- **Workflow steps appear slow locally**: the bundled local Workflow world schedules steps sequentially and each Neon round trip from this machine is ~0.5–1 s; allow 30–60 s for multi-step workflows during local E2E.
- **Storage uploads fail on Vercel with 413**: local storage driver is dev-only; configure R2.
- **Port 3000 already in use**: Next chooses another port; update `APP_URL` in `.env.local` so local signed URLs point at the running port.
