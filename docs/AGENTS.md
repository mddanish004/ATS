# Agents and Tools

All agents live under `src/agents/<name>/`. Every agent has a defined responsibility, typed inputs/outputs (Zod), deterministic fallback logic and logs execution metadata in `agent_executions` (`model_name`, `token_usage`, `latency_ms`, summary, optional structured `output_data`). LLM/external calls are never made inside a database transaction. Agents cannot run SQL, shell or access storage directly; they call service functions with backend-derived context.

## Agent inventory

| # | Agent | Folder | Responsibility / output | Auto-allowed? |
|---|---|---|---|---|
| 1 | Resume Parsing | `resume-parsing` | Deterministic text extraction (unpdf/mammoth), structured resume via LLM + heuristic fallback, profile enrichment, evidence/confidence, embeddings | Yes |
| 2 | Job Description Intelligence | `job-description` | Generate/improve description, extract required/preferred skills, experience, responsibilities, evaluation criteria, missing information, exclusionary wording flags | Draft only; applying requirements requires approval in workflow |
| 3 | Candidate Matching | `matching` | Deterministic weighted explainable match (engine); optional LLM narrative that never changes scores | Yes |
| 4 | Candidate Screening | `screening` | Screening summary, relevant experience, skill evidence, questions, concerns, factual-vs-interpretation note | Yes (internal) |
| 5 | Recruitment Workflow Orchestrator | workflows + workflow service | Maps triggers to durable workflows; approval gates; retries/cancel; tracked step state | Trusted backend orchestration only |
| 6 | Candidate Communication | `communication` | Draft emails (ack, interview invite/reminder, follow-up, status, offer, rejection) from templates/LLM fallback | Drafting yes; sending requires approval (except transactional acknowledgement per policy) |
| 7 | Interview Scheduling | `interview-service` + calendar provider | Availability, common slots, schedule records, duplicate/overlap guards, approval-gated calendar events + invitations | Availability internal; schedule creation via API; external calendar/invitation via approval |
| 8 | Interview Question Generator | `interview-questions` | Role-specific technical/behavioral questions + evaluation rubric saved to `interview_kits` | Yes (internal) |
| 9 | Interview Feedback Summarizer | `feedback-summary` | Evidence-based strengths/concerns/conflicts/follow-ups; never recommends hire; saved to `interview_summaries` | Yes (internal) |
| 10 | Recruitment Analytics | `analytics` | Answers using deterministic metrics bundle only; never invents numbers; flags sample-size limitations | Yes |
| 11 | Recruiter Copilot | `copilot/graph.ts` + `copilot-service` | LangGraph state graph + permissioned tools + conversation memory + SSE streaming + approval cards | Reads/drafts; consequential actions via approvals |

## Tool registry (`src/agents/tools.ts`)

Tools validate args with Zod, check `ctx.staff.role` against a permission, execute via services and write a compact audit row (`copilot.tool.<name>`, status, latency, request id — no personal data). Identity/org always come from the server-derived `StaffContext`.

| Tool | Permission | Behaviour |
|---|---|---|
| `list_pending_approvals` | decide_approvals | Lists pending approvals + payloads |
| `get_pending_tasks` | use_copilot | Aggregates pending approvals, new applications, upcoming interviews, interview-stage apps |
| `search_candidates` | view_candidates | Resolves job by `jobId`/`jobTitle`; ranks applicants using stored matches or deterministic preview scores; returns evidence note |
| `get_candidate_profile` | view_candidates | Structured candidate summary |
| `get_application_details` | view_candidates | Application/job/candidate/match summary |
| `get_candidate_screening` | review_matches | Returns/generates screening summary |
| `generate_job_description` | create_jobs | Draft suggestion only, never publishes |
| `list_recent_applications` | view_candidates | Recent apps in scope |
| `draft_application_emails` | use_copilot | Creates communication drafts + `SEND_EMAIL` approval requests (max 10); nothing sent |
| `propose_interview_schedule` | schedule_interviews | Validates schedule input; creates `SCHEDULE_INTERVIEW` approval |
| `get_interviewer_availability` | schedule_interviews | Provider availability minus bookings |
| `propose_stage_change` | manage_applications | Creates `CHANGE_APPLICATION_STAGE` approval |
| `decide_approval` | decide_approvals | Approve/reject pending request through approval gate |
| `get_analytics_summary` | view_analytics | Deterministic metrics + grounded insight |
| `generate_interview_questions` | submit_feedback | Generates/stores kit for interview |
| `get_interview_feedback_pending` | view_candidates | Past scheduled interviews with no feedback |

## Approval-gated actions

`schema.approval_requests` supports: `SEND_EMAIL`, `APPLY_JOB_REQUIREMENTS`, `SCHEDULE_INTERVIEW`, `CHANGE_APPLICATION_STAGE`, `UPDATE_CANDIDATE_PROFILE`, `CREATE_CALENDAR_EVENT`, `SHARE_DOCUMENT`.

Each has canonical payload hashing; `SEND_EMAIL` payload includes recipient/subject/body and execution re-validates the stored draft matches; calendar creation updates existing events in place to avoid duplicates. Publishing jobs through the normal recruiter UI/API is an explicit human action (not AI-initiated); AI-proposed requirement changes always require approval.

## Matching model

Weights default: required skills 40%, experience 25%, role relevance 20%, preferred skills 10%, certifications 5%; configurable via organization settings (normalized if not summing to 1, UI enforces 1.0). Skills checked as strong (structured skill evidence), partial (experience text / summary), or missing evidence (explicitly not proof of absence). Role relevance uses deterministic lexical cosine + title overlap. Experience uses evidenced years against min/max (above max not penalized). Certifications match job skills/title tokens. No protected attributes are accepted as inputs; output includes a human-review-only limitation and never auto-rejects/advances.
