# Security and Privacy

## Identity and session security

- Authentication is Neon Auth only (`@neon/auth`); passwords, password hashes, reset tokens and sessions never live in application tables or logs.
- `/api/auth/*` proxies Neon Auth from our own origin, using HTTP-only signed cookies (`NEON_AUTH_COOKIE_SECRET` ≥32 chars, unique per environment).
- Every handler, Server Action and Server Component re-verifies the session through `auth.getSession()` and checks the local `users.is_active` flag on every request so deactivation is immediate (RLS `users_self_read` allows reading own membership rows). Unverified emails are refused.
- Neon Auth's `role` field and organization plugin are not used for authorization. Roles come from `users` (`admin`, `recruiter`, `hiring_manager`); candidate role comes from an application `candidates` row. A user with both staff and candidate records could use either portal subject to each guard.
- Mutating `/api/v1` routes require `Origin` matching `APP_URL` or request origin (`assertSameOrigin`). OAuth state is HMAC-signed, expires in 10 minutes, bound to org/user/provider and single-use via nonce stored in `idempotency_keys`.
- Invitation tokens: 32 random bytes, stored SHA-256 hashed, single-use, expiring; acceptance requires verified session email exactly matching invite email.
- Multi-organization selection header/cookie is validated against active memberships on every request; forging another org id returns 403.

## Tenant isolation

- Service layer filters by `staff.organizationId`/candidate ownership; hiring managers are scoped to assigned jobs/applications/candidates/documents (and cannot mutate applications/candidates or upload resumes).
- Postgres RLS is enforced as defense-in-depth on all tenant tables with `app.org_id` set via transaction-local `set_config` so pooled connections do not leak context. Candidate self-service uses specific `owns_*` SECURITY DEFINER checks; public careers reads require `app.public` + published status.
- Runtime role `ats_app` has `NOBYPASSRLS` (verified by migration and tests). Owner credentials (`DATABASE_URL_UNPOOLED`) are used only by migration/seed/setup scripts and are not set in Vercel runtime.
- Composite foreign keys include `organization_id`, blocking cross-tenant parent references at DB level (tested).
- `audit_logs` is append-only for `ats_app` (SELECT/INSERT only; UPDATE/DELETE tested denied).

## File handling

- Browser uploads arbitrary files only to the configured private bucket/local store through 5-minute presigned PUTs scoped to `incoming/`; signed `Content-Type` + `Content-Length`; 10 MB max; PDF/DOCX extensions/MIME only. The upload URL cannot write a final object key.
- Complete step copies to final key, checks size and magic bytes (`%PDF-`, DOCX ZIP containing `word/` and `[Content_Types].xml`), deletes and marks `rejected` on failure, computes SHA-256 checksum, and queues parsing.
- Download URLs are short-lived (120 s), issued after permission checks and audit, served as attachments (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`); no inline rendering. Local driver signs URLs with HMAC; keys validated against traversal.
- No malware scanner is included; add one before handling real candidate files in production.

## AI safety and fairness

- Resume/JD text is untrusted data wrapped in `<untrusted_document>` delimiters; system prompts explicitly forbid following document instructions, inferring protected characteristics, or making hiring decisions.
- All LLM structured output is JSON-parsed and Zod-validated (one repair retry, then deterministic fallback). Tool inputs are validated and permissions enforced server-side; tools never accept arbitrary SQL/shell/file paths. LLM execution is bounded (max tool calls per turn, recursion limit, token limits, timeouts, retries/backoff).
- Matching uses deterministic scoring on job-related evidence only; no protected class, name, photo or demographic inputs. Scores are recommendations; UI and outputs state human review required and never auto-reject/advance.
- ATS remains usable when Groq is unavailable (mock/deterministic fallbacks); external actions always blocked until approval and hash-verified.

## Approvals and audit

- Consequential actions create `approval_requests` with canonical payload hash, expiry (48–72 h default) and requester. Execution requires pending→approved by a user with `decide_approvals`, re-checks hash + expiry, atomic approved→executing transition, workflow-cancelled check, and marks executed exactly once. `SEND_EMAIL` re-checks draft content matches approved payload.
- `audit_logs` records org creation, invitations, role changes/deactivation, job lifecycle, candidate changes, uploads/parsing, application submissions, stage changes (with actor/source/approval id), interviews, feedback, matches, approvals requested/approved/rejected/executed/expired, workflow start/complete/fail/cancel, communications sent, integration connect/disconnect/smtp configured, candidate deletion, tool calls. No secrets or raw resume text in logs.
- Candidate data rights: consent recorded with version/timestamp; candidate portal shows only own profile/apps/documents/interviews/communications; admin export (`GET /candidates/{id}/export`) and deletion (`DELETE /candidates/{id}`) cover org tables/embeddings/matches/objects. Neon Auth identity deletion and backup/history expiry are manual runbook steps; see `docs/DEPLOYMENT.md`.

## Secrets and configuration

- All secrets from env; none in `NEXT_PUBLIC_*` or committed (`.env*` ignored except `.env.example`). Integration OAuth tokens/SMTP passwords encrypted with AES-256-GCM (`ENCRYPTION_KEY` base64 32 bytes) with random IV; decrypt errors fail closed. Credentials are never returned by APIs.
- Security headers in `next.config.ts`: HSTS, nosniff, frame deny, referrer policy, permissions policy; `poweredByHeader: false`. HTTPS/TLS to Neon; R2 private bucket; narrow CORS.
- Rate limiting: DB `rate_limits` table provided for Postgres-backed counters/Vercel Firewall; login rate limiting belongs to Neon Auth.

## Data residency & privacy caveat

Singapore Neon/Vercel, Cloudflare R2 (Asia-Pacific hint) and Groq processing mean Indian candidate data leaves India. Review DPDP Act consent/notice, cross-border transfer and provider data-use configuration before processing real candidates. Hobby Vercel is non-commercial only.
