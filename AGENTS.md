<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->


---

## Project Conventions — Agentic ATS

- PRD: `PRD_v1.2_NextJS.md`; plan/decisions/architecture in `docs/`.
- Node.js 22, Next.js 16 App Router, TypeScript strict, Drizzle ORM + SQL migrations (`migrations/`), Zod validation.
- Runtime DB connection is `ats_app` with RLS (`DATABASE_URL`); migrations/seed use owner `DATABASE_URL_UNPOOLED` only.
  Never write to `neon_auth`; never use the DB owner in application runtime code.
- All tenant data access goes through `withOrgTx` / `withContextTx` helpers in `src/server/db.ts`. Keep LLM/external
  calls outside database transactions. Never leak raw resume text into workflow step inputs/outputs or logs.
- Business logic lives in `src/server/services`; route handlers/pages stay thin. Every API mutation checks
  session + local `is_active` + RBAC + org ownership + `Origin` (via `apiRoute` / `assertSameOrigin`).
- External/consequential actions require approval (`approval_requests` payload hash + expiry + single-use execution).
  Agents never reject/advance candidates or send unapproved candidate communication.
- Providers: `LLMProvider` (Groq/Mock), `EmbeddingProvider` (Cloudflare/Local), `StorageProvider` (R2/Local),
  `EmailProvider` (Gmail/SMTP/DevSink), `CalendarProvider` (Google/Dev). No hardcoded model names; configure via env.
- Commands: `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:migrate`,
  `npm run db:setup-langgraph`, `npm run db:seed`, `E2E_BASE_URL=http://localhost:3001 npx playwright test`.
- Do not commit `.env*` (except `.env.example`), test artifacts, or secrets. Seed only against non-production branches.
