-- Internal staff can resolve their own memberships from a verified session before
-- an organization is selected (needed for X-Organization-Id selection).
DROP POLICY IF EXISTS users_self_read ON "users";
CREATE POLICY users_self_read ON "users" FOR SELECT
  USING (auth_user_id = app.current_auth_user_id());
