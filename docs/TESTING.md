# Testing

## Commands

```bash
npm run typecheck
npm run lint
npm test                       # Vitest, 9 files / 49 tests at time of writing
npm run build

# Playwright (needs app running + seeded dev DB)
npm run build && npm run start -- -p 3001
E2E_BASE_URL=http://localhost:3001 npx playwright test
```

## Vitest suites

| File | Covers |
|---|---|
| `tests/unit/matching.test.ts` | Determinism, dimension bounds, evidence/missing-evidence distinction, equivalent/scaled weights, weight sensitivity, experience gap limitation, no auto-rejection limitation, skill aliases |
| `tests/unit/crypto.test.ts` | Canonical JSON + payload hash, AES-256-GCM roundtrip/random IV, signed local storage tokens (method/key/expiry binding), OAuth state signature/tamper/expiry, token hashing |
| `tests/unit/resume-parsing.test.ts` | DOCX + PDF magic sniffing and text extraction with real `unpdf`/`mammoth`; structured heuristic parsing of name/email/phone/location/summary/skills/experience/education/certs; unsupported formats rejected; missing fields stay null; prompt-injection line treated as data |
| `tests/unit/workflows.test.ts` | Outbox event → workflow mapping for all triggers; bookkeeping events ignored; identifier-only payloads; approval hook token |
| `tests/unit/permissions.test.ts` | Admin/recruiter/hiring-manager capability matrix; forbidden AppError |
| `tests/unit/llm-provider.test.ts` | Mock structured fallback + schema validation, missing-fallback failure, streaming chunking, provider status, untrusted delimiter sanitization, deterministic local embeddings + cosine ranking, chunking overlap |
| `tests/integration/rls.test.ts` | Connects as `ats_app`: role has no BYPASSRLS/SUPERUSER; audit_logs append-only privileges + UPDATE/DELETE denied; tenant isolation and cross-tenant insert denial; pooled transaction context not leaking; public reads limited to published jobs; candidate self-read limited to own records and hides matches; composite FK cross-tenant rejection; partial unique active application index |
| `tests/integration/services.test.ts` | Hiring-manager job/application scoping; invalid stage transition rejected without mutation; HM mutation forbidden; approval execution blocked after payload tamper (`PAYLOAD_HASH_MISMATCH`); pending/expired approval execution rules |
| `tests/components/ui.test.tsx` | jsdom + React Testing Library: UI primitives accessibility; ApplyPanel signed-out links/next URL, profile confirmation step, resume selection/submit step |

Integration tests run against the seeded Neon `dev` branch (from `.env.local`) using both owner and `ats_app` pools; they create and clean up temporary tenant rows.

## Playwright E2E (`tests/e2e/`)

| Spec | Flow |
|---|---|
| `session.spec.ts` | Sign in via UI, reload persistence, sign out, redirect; immediate access revocation after admin deactivates a user (API 403 + page redirect) then reactivation; seeded accounts sign in through proxy |
| `tenant-isolation.spec.ts` | Sign up new identity + create second org; verify empty lists; direct cross-tenant record/resume/timeline/job/app access returns 404; forged `X-Organization-Id` returns 403; foreign PATCH rejected; DB confirms no rows leaked and target unchanged; cleans up temp org |
| `core-flow.spec.ts` | Recruiter creates job → AI draft in mock mode → save → publish → appears in careers listing; candidate signs in from careers apply link → uploads DOCX resume via direct storage → submits application → OK in candidate portal; recruiter opens candidate, generates screening summary, recalculates match, moves stage with transition response + refreshed card/timeline; Copilot ranks candidates, drafts top-3 interview invitations (approval cards), approves two executing them; executes approval center; schedules interview using availability slots; polls approval-gated calendar/invitation approvals, approves both, verifies calendar event created and visible |

Playwright uses installed system Chrome (`/usr/bin/google-chrome`) when present, otherwise install with `npx playwright install chromium`. WebKit is not installed in this environment; Safari-equivalent manual check remains recommended. `playwright-report/` and `test-results/` are generated artifacts.

## Verified results (this environment)

- `npm run typecheck`: pass
- `npm run lint`: 0 errors, 5 warnings (Next `no-location-assign` advisories for full-page redirect after auth/organization switch)
- `npm test`: 9 test files, 49 tests passed
- Playwright Chromium against production `next start` (port 3001): session (3 passed), tenant isolation (1 passed), core-flow (1 passed, ~4 min because remote Neon round-trips and local Workflow world step scheduling)
- `npm run build`: successful; dynamic routes render with cookies (`unstable_rethrow` preserves Next dynamic bailout)

## Not covered / gaps

- No live-network tests against Groq, Workers AI, R2, Google OAuth or real SMTP (no credentials in this environment); provider code paths are implemented and unit-tested via fakes/mocks only.
- No load/performance benchmark suite (paginated listings, concurrent parsing, Copilot concurrency) beyond manual/Playwright checks.
- No separate Playwright project for WebKit or Firefox (system Chrome only here).
- Google Drive backup, malware scanning, OCR, and real SMTP/Gmail delivery remain manual/external items; see README "Known limitations".
