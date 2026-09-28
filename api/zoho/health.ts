// Reports whether the CallFlow -> Zoho integration is configured. Never
// returns secret values. With the integration secret and ?check=1 it also
// performs a live Zoho API call to prove the OAuth token works.
import { authorized } from "./_lib/auth.js";
import { coql, zohoConfig } from "./_lib/zohoClient.js";

export default async function handler(req: any, res: any) {
  const config = zohoConfig();
  const body: Record<string, unknown> = {
    zoho_oauth_configured: config.configured,
    zoho_accounts_url: config.accountsUrl,
    zoho_api_domain: config.apiDomain,
    zoho_api_version: config.apiVersion,
    supabase_configured: Boolean((process.env.CALLINGFLOW_SUPABASE_URL || process.env.SUPABASE_URL) && (process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY)),
    recording_links_configured: Boolean(process.env.CALLFLOW_ZOHO_LINK_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET),
    default_owner_configured: Boolean(process.env.CALLFLOW_ZOHO_DEFAULT_OWNER_ID),
  };
  if (req.query?.check === "1" && authorized(req, false)) {
    try {
      const rows = await coql("select id, Subject from Calls where CallFlow_Call_ID is not null limit 1");
      body.zoho_live_check = "ok";
      body.callflow_calls_in_zoho = rows.length > 0;
    } catch (error) {
      body.zoho_live_check = error instanceof Error ? error.message : "failed";
    }
  }
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json(body);
}
