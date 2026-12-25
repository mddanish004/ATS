# API Reference

Base URL: `/api/v1`. All endpoints return JSON unless noted. Full request/response types are defined by Zod schemas exported from `src/server/services/*`.

## Conventions

- **Success**: `{ "data": …, "meta"?: { "page", "pageSize", "total", "totalPages" } }`, header `x-request-id`.
- **Error**: `{ "error": { "code", "message", "details", "request_id" } }`.
- Error codes: `VALIDATION_ERROR` 422, `UNAUTHENTICATED` 401, `EMAIL_NOT_VERIFIED` 403, `FORBIDDEN` 403, `ORGANIZATION_REQUIRED` 403, `RESOURCE_NOT_FOUND` 404, `CONFLICT` 409, `RATE_LIMITED` 429, `PAYLOAD_TOO_LARGE` 413, `UNSUPPORTED_MEDIA_TYPE` 415, `APPROVAL_REQUIRED` 403, `APPROVAL_EXPIRED` 410, `APPROVAL_ALREADY_DECIDED` 409, `PAYLOAD_HASH_MISMATCH` 409, `INTEGRATION_NOT_CONFIGURED` 503, `UPSTREAM_UNAVAILABLE` 503, `INTERNAL_ERROR` 500.
- **Auth**: session cookies set by `/api/auth/*` via Neon Auth. Mutating `/api/v1` requests require an `Origin` header matching `APP_URL` or the request origin (CSRF). Multi-organization users pass `X-Organization-Id`; otherwise the sole active membership or `active_org` cookie is used.
- **Pagination**: `page` (≥1), `pageSize` (1..100), `sort`, `order` where supported.
- All list/read endpoints enforce organization isolation and role data scoping (hiring managers see only assigned jobs/candidates/applications).

## Auth / identity

| Method | Path | Notes |
|---|---|---|
| GET | `/auth/me` | Session user + active memberships + candidate profiles |
| POST | `/auth/organizations` | Verified user creates org → admin membership |
| GET/POST | `/auth/invitations` | Admin list / create invite (returns single-use `acceptUrl` once) |
| POST | `/auth/invitations/accept` | `{ token }`; verified matching email required |
| POST | `/auth/candidate-profile` | Verified user creates/updates consenting candidate profile in an org (by `organizationId`, published `jobId`, or `organizationSlug`) |
| GET | `/auth/users` | Admin list staff |
| PATCH | `/auth/users/{id}` | Admin changes role / activates/deactivates (last-admin guard) |
| PATCH | `/auth/organization` | Admin updates org profile, matching weights, retention, follow-up thresholds |

## Jobs

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/jobs` | List (filters: status, search, department, sort) / create draft |
| GET/PATCH | `/jobs/{id}` | Details (+ stage counts, HM) / update fields |
| POST | `/jobs/{id}/publish` | Requires description ≥20 chars and titles; enqueues `job.published` |
| POST | `/jobs/{id}/close` | Close |
| POST | `/jobs/{id}/ai/generate-description` | `{ prompt?, apply? }`; draft suggestion, never publishes |
| POST | `/jobs/{id}/ai/analyze` | Requirements/gaps/wording analysis |
| GET | `/jobs/{id}/applications` | Paginated applications |
| GET | `/jobs/{id}/matches` | Ranked persisted matches |

## Candidates & resumes

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/candidates` | Paginated search (skill, location, experience, sort) / create sourced candidate |
| GET/PATCH | `/candidates/{id}` | Details (profile, applications, documents, matches, interviews, communications, stage history) / update |
| DELETE | `/candidates/{id}` | Admin; deletes org-scoped candidate data + stored resume objects (Neon Auth identity not auto-deleted) |
| GET | `/candidates/{id}/applications` | Candidate applications |
| GET | `/candidates/{id}/timeline` | Composed activity timeline |
| GET | `/candidates/{id}/export` | Admin JSON export of candidate data |
| GET | `/candidates/{id}/resume` | Resume metadata + parsing status |
| GET | `/candidates/{id}/resume/{doc_id}/download-url` | Short-lived presigned download URL |
| POST | `/resumes/upload-url` | `{ filename, size, mimeType?, candidateId? }`; staff or candidate; returns `documentId`, `uploadUrl`, `headers`, `expiresAt` |
| POST | `/resumes/{id}/complete` | Verifies copy/size/magic bytes, rejects or queues parsing workflow |

Candidate extension endpoints:

| Method | Path | Notes |
|---|---|---|
| PATCH | `/candidate/profile` | Candidate edits own profile (limited fields + skills) |
| GET/POST | `/candidate/applications` | List own applications / apply `{ jobId, resumeDocumentId }` |
| GET | `/candidate/resumes/{id}/download-url` | Own resume download URL |

## Applications

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/applications` | List (filters stage/status/job/candidate/search) / staff create |
| GET/PATCH | `/applications/{id}` | Details / update resume or source |
| POST | `/applications/{id}/transition` | `{ newStage, reason? }`; validation + stage history + audit + outbox |
| POST | `/applications/{id}/withdraw` | Candidate withdraw own application |
| GET | `/applications/{id}/history` | Stage history |
| POST | `/applications/{id}/match` | Recompute explainable match |
| POST | `/applications/{id}/screen` | Generate/update screening summary (auto-allowed internal action) |

## Interviews

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/interviews` | List (upcoming/status/job/interviewer) / schedule (validates conflicts) |
| GET | `/interviews/availability` | `interviewerId?`, `startDate`, `endDate`, `timezone`; provider availability minus booked interviews |
| GET/PATCH | `/interviews/{id}` | Details (+ feedback, kit, summary) / reschedule |
| POST | `/interviews/{id}/cancel` | Cancels + best-effort calendar cancel |
| POST | `/interviews/{id}/feedback` | `{ rating, feedback, strengths[], concerns[] }`; queues summary workflow |
| POST | `/interviews/{id}/ai/questions` | Generate job-related question kit + rubric |
| POST | `/interviews/{id}/ai/summarize` | Summarize feedback themes/conflicts/follow-up questions (never hires) |

## Copilot

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/copilot/conversations` | Own conversations / create |
| GET | `/copilot/conversations/{id}` | Conversation + messages |
| POST | `/copilot/conversations/{id}/messages` | `{ content, context? }`; JSON by default, SSE (`Accept: text/event-stream`) emits `status`, `tool`, `approval`, `token`, `done` events |
| GET | `/copilot/executions/{id}` | Status for workflow / approval / execution id |
| POST | `/copilot/actions/{id}/approve` | Human approval (executes per approval gate) |
| POST | `/copilot/actions/{id}/reject` | Reject |

## Workflows, approvals, analytics, integrations, notifications

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/workflows` | List / manually start a workflow with org-verified IDs |
| GET | `/workflows/{id}` | Workflow + steps + approvals + agent runs |
| POST | `/workflows/{id}/cancel`, `/retry` | Cancel active / retry failed |
| GET | `/workflows/{id}/steps` | Step history |
| GET | `/approvals` | Paginated approval center list (`status`, `actionType`) |
| GET | `/approvals/{id}` | Details |
| POST | `/approvals/{id}/approve`, `/reject` | Decision; approve resumes waiting workflow hook or executes synchronously |
| GET | `/analytics/overview`, `/funnel`, `/time-to-hire`, `/source-performance`, `/pipeline` | Deterministic metrics (`from`, `to` query dates, UTC) |
| POST | `/analytics/ai/insights` | `{ question?, from?, to? }` grounded insights + metrics |
| GET | `/integrations` | Admin status of Gmail/Calendar/Drive/SMTP (no secrets returned) |
| GET | `/integrations/google/connect?provider=...` | Admin; redirects to Google OAuth with signed 10-minute single-use state |
| GET | `/integrations/google/callback` | Verifies state/session, consumes nonce, encrypts tokens, redirects to `/integrations` |
| POST | `/integrations/smtp` | Admin SMTP config (AES-256-GCM encrypted at rest) |
| POST | `/integrations/{id}/disconnect` | Admin disconnect + delete stored credentials |
| GET | `/integrations/{id}/status` | Sanitized status |
| GET | `/notifications` | Own notifications + unread count |
| POST | `/notifications/{id}/read`, `/notifications/read-all` | Mark read |

## Non-`/api/v1` routes

- `GET /api/health` — `{ status, checks: { database, auth, llm, embeddings, storage }, timestamp }`.
- `GET /api/cron/daily` — requires `Authorization: Bearer $CRON_SECRET`; dispatches outbox, expires approvals, cancels orphaned workflow approvals, cleans abandoned pending uploads, fails stuck workflows, queues bounded follow-ups, notifies upcoming interviews, cleans old read notifications.
- `/api/auth/*` — Neon Auth proxy handler (`@neon/auth`).
- `/api/storage/local/[...key]` — dev/test signed PUT/GET local storage endpoints (never used when R2 driver active).
