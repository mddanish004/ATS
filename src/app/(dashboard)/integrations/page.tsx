import { IntegrationsClient, type IntegrationsState } from "@/components/integrations-client";
import { PageHeader } from "@/components/ui";
import { requireStaffPage } from "@/server/auth/page-guards";
import { listIntegrations } from "@/server/services/integrations-service";

export const metadata = { title: "Integrations" };

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const staff = await requireStaffPage("configure_integrations");
  const data = await listIntegrations(staff);
  const params = await searchParams;
  return (
    <>
      <PageHeader
        title="Integrations"
        description="Optional external services. Nothing is enabled silently; integrations activate only when credentials are configured and the policy flag is enabled."
      />
      <IntegrationsClient
        initial={data as unknown as IntegrationsState}
        connectedParam={params.connected}
        errorParam={params.error}
      />
    </>
  );
}
