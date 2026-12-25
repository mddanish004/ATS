# Deployment

## Target

- Vercel project (Next.js 16, Node 22), region `sin1` (set in `vercel.json`) near Neon Singapore.
- Neon Postgres project in `aws-ap-southeast-1` (Singapore) with branches (`production`, `dev`/previews).
- Cloudflare R2 bucket per environment (private, CORS per `infrastructure/r2-cors.json`), Workers AI for embeddings.
- Groq API for LLM inference.
- Optional Google OAuth (Gmail send, Calendar, Drive) and SMTP for application email.
- Neon Auth for identity with custom SMTP + trusted domains per environment.

> Vercel Hobby plan is limited to personal, non-commercial use. Move to an appropriate paid plan before an organization uses this ATS for real hiring. Hobby also limits functions to 300 s, request bodies to 4.5 MB and cron to once a day (imprecise timing). Keep every workflow step well below 300 s and rely on the daily cron for reconciliation, not time-sensitive actions.

## Environment matrix

| Variable | Local dev | Preview | Production | Notes |
|---|---|---|---|---|
| `APP_URL` | `http://localhost:3000` (or actual port) | preview URL | production URL | No trailing slash |
| `DATABASE_URL` | pooled `ats_app` on dev branch | pooled `ats_app` on preview branch | pooled `ats_app` on production branch | Never owner |
| `DATABASE_URL_UNPOOLED` | available to scripts only | not set in Vercel runtime | not set in Vercel runtime | Migrations/seed/setup only |
| `NEON_AUTH_BASE_URL` | branch Auth URL | preview branch Auth URL | production Auth URL | |
| `NEON_AUTH_COOKIE_SECRET` | unique ≥32 chars | unique | unique | Differs per env |
| `DEV_ASSUME_EMAIL_VERIFIED` | `true` with `.test` seed accounts | only for seeded demos | **unset/false** | Refused when `VERCEL_ENV=production` |
| `SEED_PASSWORD` | set | only if seeding preview | never | Scripts refuse production |
| `GROQ_API_KEY`, `GROQ_MODEL` | optional (mock fallback) | optional | required for live AI | No hardcoded model |
| `R2_*`, `CLOUDFLARE_API_TOKEN` | optional (local driver) | separate dev bucket | production bucket | Never share buckets across envs |
| `ENCRYPTION_KEY`, `CRON_SECRET` | unique | unique | unique | |
| Google/SMTP vars | optional | optional | optional | Flags default false; must be explicitly enabled |
| `VERCEL_ENV` | set by Vercel automatically; scripts/dev `.env.local` uses `development` | preview | production | |

Do not put `DATABASE_URL_UNPOOLED`, `SEED_PASSWORD`, R2 secret keys or `ENCRYPTION_KEY` in `NEXT_PUBLIC_*`.

## Release procedure

1. **Provision Neon** (production branch optional but recommended separate from previews). Create `ats_app` role as in README and set `NOBYPASSRLS`, `GRANT CONNECT/USAGE`.
2. **Enable Neon Auth** on the branch (Better Auth provider). Disable/do not use the org plugin. Configure custom SMTP and add trusted domains for every deployment URL (production + preview + localhost only if needed). Verify `auth_methods.email_password` and verification requirements.
3. **Migrate** from a trusted machine/CI job with `DATABASE_URL_UNPOOLED` set to the target branch:
   ```bash
   npm ci
   npm run db:migrate
   npm run db:setup-langgraph
   # development/branch environments only:
   npm run db:seed
   ```
   Sanity check: `select count(*) from pg_policy;` and `select rolbypassrls from pg_roles where rolname='ats_app';` (false).
4. **R2**: create bucket, apply CORS with real origins, disable public access, add 1-day lifecycle delete on `incoming/`, create scoped token. Same for preview bucket separately.
5. **Vercel**: import repository, set environment variables per environment, set project region `sin1` (or rely on `vercel.json`), deploy. Set `APP_URL` to the final deployment URL.
6. **Smoke test**:
   - `GET /api/health` → 200 with `database: ok`, `auth: configured`, expected llm/embeddings/storage modes.
   - `GET /api/cron/daily` without auth → 401; with `Authorization: Bearer $CRON_SECRET` → 200.
   - Sign in (production should require real Neon Auth verification), create org, invite user, create/publish job, browse careers, apply with a PDF/DOCX upload (R2 direct), confirm workflow completes and match/screening appear, approve an action, verify audit/execution.
7. **Cron**: `vercel.json` schedules `GET /api/cron/daily` at `0 2 * * *` (Hobby daily). Set `CRON_SECRET` in Vercel. For load, Vercel cron sends `Authorization: Bearer $CRON_SECRET` only if configured? Vercel crons do **not** automatically send your custom CRON_SECRET; ensure `CRON_SECRET` matches Vercel's `CRON_SECRET` project env (Vercel injects `Authorization: Bearer <CRON_SECRET>` when the env var is named `CRON_SECRET`). Confirm on deployment; otherwise call from an external scheduler with the header.

## Backups and restore drill

- **Neon**: use branch history/snapshots within plan retention (Free: 6 h restore history) plus documented `pg_dump "$DATABASE_URL_UNPOOLED" --format=custom --file=ats-$(date +%F).dump` on a schedule; restore with `pg_restore --clean --if-exists`.
- **R2**: not branched by Neon. Back up objects with `rclone sync r2:ats-documents ./backup/ats-documents` (or server-side copy to a backup bucket). Restore with `rclone sync`.
- **Restore test**: restore dump into a new Neon branch, run `npm run db:migrate` (idempotent) + `npm run db:setup-langgraph` if needed, point a preview at the restored branch, verify sign-in/job/candidate/document download. Record outcome and date; don't assume backups work untested.
- **Neon Auth identities**: `neon_auth` is managed by Neon Auth and excluded from app dumps; confirm Neon Auth backup/snapshot coverage separately.

## Candidate deletion / privacy operations

1. Admin calls `DELETE /api/v1/candidates/{id}` → removes org-scoped candidate, applications (cascades), resumes/matches/embeddings/interviews/communications, and stored objects; writes audit log.
2. If the person's Neon Auth identity is not used by any other org/role, remove it in the Neon Auth admin console/API manually (the app intentionally does not touch `neon_auth`).
3. Remove from backups/history per retention policy (accelerate Neon history expiry by resetting branch or consider deleting/recreating branch if required by legal obligations—confirm with Neon).
4. Document request, scope, date and completion.

## Rollback

- Vercel: promote previous deployment (Instant Rollback) for app code; coordinate DB migrations (prefer additive migrations; destructive changes need a follow-up cleanup release).
- Workflows/approvals: cancel stuck workflows from `/automations` or API; failed approvals remain auditable. Idempotency keys prevent duplicate sends on retries; if an external action partially failed, verify provider state before retrying (approval transitions revert to `approved` on executor error so retry is possible).

## Limits to recheck before production

Current free-tier numbers change: recheck Neon (storage/compute/restore window), R2 (10 GB, Class A/B ops, egress), Workers AI neurons/day, Groq rate limits, Vercel Hobby (non-commercial, 300 s functions, 4.5 MB request bodies, daily imprecise cron, ~50k workflow events/month). Configure billing alerts on R2 and provider dashboards.
