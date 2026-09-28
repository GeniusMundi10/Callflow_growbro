import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { url: string; method: string; body: any };

function jsonResponse(body: unknown, status = 200) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("runSync", () => {
  let calls: Call[];
  let refuseToNumber = false;

  beforeEach(() => {
    vi.resetModules();
    calls = [];
    refuseToNumber = false;
    process.env.SUPABASE_URL = "https://db.test";
    process.env.SUPABASE_SECRET_KEY = "service";
    process.env.CALLFLOW_ZOHO_CLIENT_ID = "cid";
    process.env.CALLFLOW_ZOHO_CLIENT_SECRET = "csecret";
    process.env.CALLFLOW_ZOHO_REFRESH_TOKEN = "rt";
    process.env.CALLINGFLOW_INTEGRATION_SECRET = "link-secret";

    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method || "GET";
      const body = typeof init.body === "string" ? (() => { try { return JSON.parse(init.body as string); } catch { return init.body; } })() : init.body;
      calls.push({ url, method, body });

      if (url.includes("/oauth/v2/token")) return jsonResponse({ access_token: "tok", api_domain: "https://www.zohoapis.in", expires_in: 3600 });
      if (url.includes("callflow_zoho_oauth_cache") && method === "GET") return jsonResponse([]);
      if (url.includes("callflow_zoho_settings")) return jsonResponse([{ sync_enabled: true, sync_missed_calls: true, create_lead_on_no_match: false, lookup_modules: ["Contacts", "Leads"] }]);
      if (url.includes("telephony_route_history")) return jsonResponse([]);
      if (url.includes("telephony_routes")) return jsonResponse([{ did_e164: "+911144454643", source_name: "MDR Website", agent_name: "Deepak Prasad", agent_mobile: "9218182013" }]);
      if (url.includes("callflow_zoho_user_map")) return jsonResponse([{ agent_name: "Deepak Prasad", zoho_user_id: "233017000061051001", active: true }]);
      if (url.includes("/rpc/callflow_zoho_claim_due")) return jsonResponse([{ call_key: "1790580308.2845", due_at: "2026-09-28T07:27:00.123456+00:00", sync_attempts: 0 }]);
      if (url.includes("telephony_cdr_records")) return jsonResponse([{ record_key: "r1", started_at: "2026-09-28T07:25:08Z", answered_at: "2026-09-28T07:25:31Z", ended_at: null, duration_seconds: 32, billable_seconds: 9, disposition: "ANSWERED", direction: "outbound", outbound_did: "+911144454643", destination: "+919899567160", caller_number: "+911144454643", linked_id: "1790580308.2845", unique_id: "1790580308.2845", created_at: "2026-09-28T07:26:00Z" }]);
      if (url.includes("call_recordings")) return jsonResponse([{ id: "7b0b2c1e-3a4d-4f5e-8a6b-1c2d3e4f5a6b", linked_id: "1790580308.2845", upload_status: "uploaded", storage_path: "2026/09/28/x.wav", size_bytes: 5000, created_at: "2026-09-28T07:26:00Z", direction: "outbound" }]);
      if (url.includes("telephony_call_analyses")) return jsonResponse([{ summary: "Customer wants BIS certification pricing." }]);
      if (url.includes("callflow_zoho_dial_intents") && method === "GET") return jsonResponse([]);
      if (url.includes("/crm/v8/coql")) {
        const query = String(body?.select_query || "");
        if (query.startsWith("select id, Full_Name, Account_Name")) return new Response(null, { status: 204 });
        if (query.includes("from Leads")) return jsonResponse({ data: [{ id: "233017000060121157", Full_Name: "Herbal Care" }] });
        if (query.includes("from Calls")) return jsonResponse({ data: [{ id: "900", Subject: "Outgoing call to Herbal Care", Call_Type: "Outbound", Voice_Recording__s: "https://phonebridge.zoho.in/x", CallFlow_Call_ID: null, Owner: { name: "Sain" } }] });
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/crm/v8/Calls") && method === "POST" && refuseToNumber && body?.data?.[0]?.To_Number__s) {
        return jsonResponse({ data: [{ status: "error", code: "INVALID_DATA", message: "invalid data", details: { api_name: "To_Number__s" } }] }, 400);
      }
      if (url.endsWith("/crm/v8/Calls") && method === "POST") return jsonResponse({ data: [{ status: "success", code: "SUCCESS", details: { id: "555" } }] }, 201);
      if (url.includes("/crm/v8/users")) return jsonResponse({ users: [] });
      return jsonResponse([]);
    }));
  });

  it("creates one tagged Zoho call linked to the matched Lead, owned by the mapped user, and stores the SmartDial comparison", async () => {
    const { runSync } = await import("./syncWorker.js");
    const result = await runSync();
    expect(result.results).toEqual([{ call_key: "1790580308.2845", status: "synced", zoho_call_id: "555" }]);

    const create = calls.find((c) => c.url.endsWith("/crm/v8/Calls") && c.method === "POST")!;
    const record = create.body.data[0];
    expect(record).toMatchObject({
      Call_Type: "Outbound",
      $se_module: "Leads",
      What_Id: { id: "233017000060121157" },
      Owner: { id: "233017000061051001" },
      CallFlow_Call_ID: "1790580308.2845",
      To_Number__s: "+919899567160",
    });
    expect(record.CallFlow_Recording).toMatch(/^https:\/\/grow-brow-calling-flow\.vercel\.app\/api\/zoho\/recording\?id=7b0b2c1e/);
    expect(record.CallFlow_Summary).toContain("BIS certification");

    const authHeader = (vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith("/crm/v8/Calls"))![1] as RequestInit).headers as Record<string, string>;
    expect(authHeader.Authorization).toBe("Zoho-oauthtoken tok");

    const saved = calls.find((c) => c.url.includes("callflow_zoho_calls?call_key=eq.") && c.method === "PATCH" && c.body?.sync_status === "synced")!;
    expect(saved.body).toMatchObject({ zoho_call_id: "555", match_source: "phone_search", zoho_record_name: "Herbal Care", agent_name: "Deepak Prasad" });
    expect(saved.body.smartdial_matches[0]).toMatchObject({ source: "smartdial", has_recording: true });

    const cleared = calls.find((c) => c.method === "PATCH" && c.url.includes("due_at=eq.") && c.body?.needs_sync === false);
    expect(cleared?.url).toContain(encodeURIComponent("2026-09-28T07:27:00.123456+00:00"));

    // Never touches SmartDial / PhoneBridge.
    expect(calls.some((c) => c.url.includes("phonebridge"))).toBe(false);
  });

  it("still logs the call when Zoho refuses an optional field", async () => {
    refuseToNumber = true;
    const { runSync } = await import("./syncWorker.js");
    const result = await runSync();
    expect(result.results[0]).toMatchObject({ status: "synced", zoho_call_id: "555" });
    const posts = calls.filter((c) => c.url.endsWith("/crm/v8/Calls") && c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].body.data[0].To_Number__s).toBeUndefined();
    const logged = calls.find((c) => c.url.includes("callflow_zoho_sync_log") && c.body?.action === "create_call");
    expect(logged?.body.message).toContain("To_Number__s");
  });
});
