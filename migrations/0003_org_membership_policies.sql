CREATE OR REPLACE FUNCTION app.is_active_member(p_org_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    WHERE u.organization_id = p_org_id
      AND u.auth_user_id = app.current_auth_user_id()
      AND u.is_active = true
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_candidate_member(p_org_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM candidates c
    WHERE c.organization_id = p_org_id
      AND c.auth_user_id = app.current_auth_user_id()
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.is_active_member(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.is_candidate_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_active_member(uuid) TO ats_app;
GRANT EXECUTE ON FUNCTION app.is_candidate_member(uuid) TO ats_app;
--> statement-breakpoint
DROP POLICY IF EXISTS organizations_member_read ON "organizations";
CREATE POLICY organizations_member_read ON "organizations" FOR SELECT
  USING (app.is_active_member(id) OR app.is_candidate_member(id));
