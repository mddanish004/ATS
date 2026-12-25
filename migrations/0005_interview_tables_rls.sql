ALTER TABLE "interview_kits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "interview_kits";
CREATE POLICY tenant_isolation ON "interview_kits" FOR ALL
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());
--> statement-breakpoint
ALTER TABLE "interview_summaries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON "interview_summaries";
CREATE POLICY tenant_isolation ON "interview_summaries" FOR ALL
  USING (organization_id = app.current_org_id())
  WITH CHECK (organization_id = app.current_org_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "interview_kits" TO ats_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "interview_summaries" TO ats_app;
