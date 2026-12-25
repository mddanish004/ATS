-- ---------------------------------------------------------------------------
-- Constraints, helper functions, Row-Level Security and least-privilege grants
-- ---------------------------------------------------------------------------
-- Partial unique index: at most one active (or hired) application per candidate-job
CREATE UNIQUE INDEX IF NOT EXISTS "applications_active_pair_uq"
  ON "applications" ("organization_id", "candidate_id", "job_id")
  WHERE "status" IN ('active', 'hired');
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_chk"
  CHECK ("role" IN ('admin', 'recruiter', 'hiring_manager'));
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_status_chk"
  CHECK ("status" IN ('draft', 'published', 'paused', 'closed', 'archived'));
--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_status_chk"
  CHECK ("status" IN ('active', 'hired', 'rejected', 'withdrawn'));
--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_stage_chk"
  CHECK ("current_stage" IN ('applied','screening','interview','offer','hired','rejected','withdrawn',
    'resume_review','recruiter_review','hiring_manager_review','technical_interview','final_interview','offer_pending'));
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_status_chk"
  CHECK ("status" IN ('pending','approved','rejected','executing','executed','expired','cancelled'));
--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_status_chk"
  CHECK ("status" IN ('pending','running','waiting_approval','completed','failed','cancelled','retry_scheduled'));
--> statement-breakpoint

-- Helper functions. SECURITY DEFINER helpers read the candidate ownership relation
-- without recursing through RLS; they are owned by the migration role and only
-- expose boolean ownership answers.
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.org_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_auth_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.auth_user_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.public_read() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.public', true), '') = 'true'
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.system_access() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.system', true), '') = 'true'
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_invite_hash() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.invite_token_hash', true), '')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.owns_candidate(p_candidate_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM candidates c
    WHERE c.id = p_candidate_id
      AND c.auth_user_id = app.current_auth_user_id()
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.owns_application(p_application_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM applications a
    JOIN candidates c ON c.organization_id = a.organization_id AND c.id = a.candidate_id
    WHERE a.id = p_application_id
      AND c.auth_user_id = app.current_auth_user_id()
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.owns_interview(p_interview_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM interviews i
    JOIN applications a ON a.organization_id = i.organization_id AND a.id = i.application_id
    JOIN candidates c ON c.organization_id = a.organization_id AND c.id = a.candidate_id
    WHERE i.id = p_interview_id
      AND c.auth_user_id = app.current_auth_user_id()
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.current_org_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.current_auth_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.public_read() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.system_access() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.current_invite_hash() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.owns_candidate(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.owns_application(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.owns_interview(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO ats_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ats_app;
--> statement-breakpoint

-- Enable RLS on every organization-owned table
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'users','candidates','jobs','resume_documents','applications','candidate_experiences',
    'candidate_education','candidate_skills','application_stage_history','candidate_job_matches',
    'interviews','interview_feedback','communications','email_templates','integrations',
    'workflows','workflow_steps','approval_requests','agent_executions','notifications',
    'audit_logs','copilot_conversations','copilot_messages','document_embeddings','invitations'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',
      t
    );
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS organizations_tenant_read ON "organizations";
CREATE POLICY organizations_tenant_read ON "organizations" FOR SELECT
  USING (id = app.current_org_id() OR app.system_access());
--> statement-breakpoint
DROP POLICY IF EXISTS organizations_public_read ON "organizations";
CREATE POLICY organizations_public_read ON "organizations" FOR SELECT
  USING (app.public_read());
--> statement-breakpoint
DROP POLICY IF EXISTS organizations_insert ON "organizations";
CREATE POLICY organizations_insert ON "organizations" FOR INSERT
  WITH CHECK (app.current_auth_user_id() IS NOT NULL OR app.system_access());
--> statement-breakpoint
DROP POLICY IF EXISTS organizations_update ON "organizations";
CREATE POLICY organizations_update ON "organizations" FOR UPDATE
  USING (id = app.current_org_id() OR app.system_access())
  WITH CHECK (id = app.current_org_id() OR app.system_access());
--> statement-breakpoint

-- Public published-job reads (careers portal)
DROP POLICY IF EXISTS jobs_public_read ON "jobs";
CREATE POLICY jobs_public_read ON "jobs" FOR SELECT
  USING (app.public_read() AND status = 'published' AND deleted_at IS NULL);
--> statement-breakpoint

-- Candidate self-service reads (own profile, applications, documents, interviews, messages)
DROP POLICY IF EXISTS candidates_self_read ON "candidates";
CREATE POLICY candidates_self_read ON "candidates" FOR SELECT
  USING (auth_user_id = app.current_auth_user_id());
--> statement-breakpoint
DROP POLICY IF EXISTS applications_self_read ON "applications";
CREATE POLICY applications_self_read ON "applications" FOR SELECT
  USING (app.owns_application(id));
--> statement-breakpoint
DROP POLICY IF EXISTS resume_documents_self_read ON "resume_documents";
CREATE POLICY resume_documents_self_read ON "resume_documents" FOR SELECT
  USING (app.owns_candidate(candidate_id));
--> statement-breakpoint
DROP POLICY IF EXISTS candidate_experiences_self_read ON "candidate_experiences";
CREATE POLICY candidate_experiences_self_read ON "candidate_experiences" FOR SELECT
  USING (app.owns_candidate(candidate_id));
--> statement-breakpoint
DROP POLICY IF EXISTS candidate_education_self_read ON "candidate_education";
CREATE POLICY candidate_education_self_read ON "candidate_education" FOR SELECT
  USING (app.owns_candidate(candidate_id));
--> statement-breakpoint
DROP POLICY IF EXISTS candidate_skills_self_read ON "candidate_skills";
CREATE POLICY candidate_skills_self_read ON "candidate_skills" FOR SELECT
  USING (app.owns_candidate(candidate_id));
--> statement-breakpoint
DROP POLICY IF EXISTS interviews_self_read ON "interviews";
CREATE POLICY interviews_self_read ON "interviews" FOR SELECT
  USING (app.owns_interview(id));
--> statement-breakpoint
DROP POLICY IF EXISTS communications_self_read ON "communications";
CREATE POLICY communications_self_read ON "communications" FOR SELECT
  USING (app.owns_candidate(candidate_id));
--> statement-breakpoint

-- Invitation token lookup (hash must match a transaction-local GUC set by the server)
DROP POLICY IF EXISTS invitations_token_lookup ON "invitations";
CREATE POLICY invitations_token_lookup ON "invitations" FOR SELECT
  USING (token_hash = app.current_invite_hash());
--> statement-breakpoint

-- Append-only audit log policies (SELECT + INSERT only)
DROP POLICY IF EXISTS audit_logs_select ON "audit_logs";
CREATE POLICY audit_logs_select ON "audit_logs" FOR SELECT
  USING (organization_id = app.current_org_id());
--> statement-breakpoint
DROP POLICY IF EXISTS audit_logs_insert ON "audit_logs";
CREATE POLICY audit_logs_insert ON "audit_logs" FOR INSERT
  WITH CHECK (organization_id = app.current_org_id());
--> statement-breakpoint

-- Idempotency keys: org-scoped or system dispatcher
ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS idempotency_scope ON "idempotency_keys";
CREATE POLICY idempotency_scope ON "idempotency_keys" FOR ALL
  USING (organization_id = app.current_org_id() OR app.system_access() OR organization_id IS NULL)
  WITH CHECK (organization_id = app.current_org_id() OR app.system_access() OR organization_id IS NULL);
--> statement-breakpoint

-- outbox_events intentionally has no tenant RLS: the cross-tenant dispatcher reads
-- identifiers only. It is never exposed through API responses.
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS outbox_dispatcher ON "outbox_events";
CREATE POLICY outbox_dispatcher ON "outbox_events" FOR ALL
  USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Rate limits are global counters keyed by hashed identity/route
ALTER TABLE "rate_limits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS rate_limits_all ON "rate_limits";
CREATE POLICY rate_limits_all ON "rate_limits" FOR ALL USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Least-privilege grants for the runtime role
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ats_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ats_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM ats_app;
GRANT SELECT, INSERT ON "audit_logs" TO ats_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "outbox_events" TO ats_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "idempotency_keys" TO ats_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM ats_app;
GRANT USAGE ON SCHEMA public TO ats_app;
--> statement-breakpoint
-- Ensure the runtime role cannot bypass RLS
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ats_app' AND (rolbypassrls OR rolsuper)) THEN
    RAISE EXCEPTION 'ats_app must not have BYPASSRLS or SUPERUSER';
  END IF;
END $$;
