import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { server, SERVICE, SITE } from "./server.mjs";

// The whole journey on the real API code and the real database rules, in memory: GrowBro staff create a client, its people sign in,
// a phone uploads a call, the call is scored. A second company, Beta, has people with the same names and keeps trying to get in.
// OpenAI and ElevenLabs are played by `outside`. Nothing leaves this process.

type Answer = { status: number; body: any };
let project: Awaited<ReturnType<typeof server>>;
const prompts: string[] = [], logged: string[] = [];
const sent = { openai: 0, elevenlabs: 0 };

const analysis = {
  customerName: "Ravi", companyName: null, phoneNumber: null, productRequirement: "Implants", budgetRange: null, timelineForPurchase: null, decisionMakerStatus: null, keyObjections: null, nextFollowUpDate: null, nextActionRequired: "Send the price",
  summary: "Asked about implants.", sentiment: "positive", leadScore: 70, estimatedRevenue: 50000, revenueCategory: "high_potential", buyingSignals: [], painPoints: [], competitorMentions: [], complianceOrRiskFlags: [], callQualityScore: 80,
  buyingUrgency: "within_15_days", potentialRevenueBand: "above_2_5_lakhs", metricEvaluations: [{ metricId: "knowledge_impartation", triggerPresent: true, status: "hit", evidence: "x", reasoning: "x", confidence: 1 }],
  coachingSummary: null, improvementAreas: [], recommendedActionables: [], agentSpeaker: "Speaker 1", agentName: "Asha",
};
const minutes = { summary: "Weekly plan.", meetingTitle: "Plan", attendees: [], topics: [], decisions: [], actionItems: [], nextFollowUpDate: null, nextSteps: null };
const tags = { callType: "new_enquiry", serviceLines: [], objections: ["price_high"], nextSteps: [], leadActions: [], serviceOther: null, objectionOther: null, confidence: 0.9 };
const spoken = "hello this is asha i wanted to ask about the implant price and how many visits it takes please tell me everything about it today thank you".split(" ");
async function outside(url: URL, init: RequestInit) {
  if (url.hostname === "api.openai.com") {
    sent.openai += 1;
    const body = JSON.parse(String(init.body));
    prompts.push(JSON.stringify(body.messages));
    const kind = body.response_format?.json_schema?.name;
    const content = kind === "sales_call_analysis" ? JSON.stringify(analysis) : kind === "call_minutes" ? JSON.stringify(minutes) : kind === "call_tags" ? JSON.stringify(tags) : body.messages.at(-1).content;
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
  }
  if (url.hostname === "api.elevenlabs.io") {
    sent.elevenlabs += 1;
    return new Response(JSON.stringify({ language_code: "en", words: spoken.map((text, i) => ({ type: "word", text, start: i, end: i + 0.8, speaker_id: `speaker_${i % 12 < 6 ? 0 : 1}` })) }));
  }
  throw new Error(`nobody plays ${url.href}`);
}

const file = (path: string) => import(/* @vite-ignore */ `../../../api/${path}.ts`);
async function call(path: string, method: string, token: string | null, body?: unknown, query: Record<string, string> = {}): Promise<Answer> {
  const res: any = { statusCode: 200, headersSent: false, body: null, headers: {}, setHeader(k: string, v: string) { this.headers[k] = v; }, status(code: number) { this.statusCode = code; return this; }, json(value: unknown) { this.body = value; this.headersSent = true; return this; }, end() { this.headersSent = true; return this; } };
  const headers: Record<string, string> = { host: "callflow.test", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  await (await file(path)).default({ method, url: `/api/${path}`, headers, query, body }, res);
  // Anything the browser sees or we log must never carry these.
  expect(JSON.stringify(res.body) ?? "").not.toMatch(new RegExp(`${SERVICE}|action_link|ciphertext`));
  return { status: res.statusCode, body: res.body };
}
/** What the app itself may do: the database's own rules decide. */
const app = async (token: string, path: string, init: RequestInit = {}) => {
  const r = await fetch(`${SITE}/rest/v1/${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation", ...init.headers } });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const job = () => call("analytics/process-pending", "GET", "cron-secret");

const staff = { id: "00000000-0000-4000-8000-0000000000aa", email: "staff@growbro.test" };
let staffToken = "", staffWeak = "";
type Company = { id: string; link: string; people: Record<string, string>; token: Record<string, string> };
const companies: Record<string, Company> = {};
const tokenOf = (link: string) => /#t=(.+)$/.exec(link)![1];
/** Opens a set-password link, as the page does. */
async function openLink(link: string, password: string) {
  const post = async (path: string, body: unknown, token = "", method = "POST") => { const r = await fetch(`${SITE}/auth/v1/${path}`, { method, body: JSON.stringify(body), headers: { apikey: "public", ...(token ? { authorization: `Bearer ${token}` } : {}) } }); return { status: r.status, body: await r.json() as any }; };
  const { status, body } = await post("verify", { type: "recovery", token_hash: tokenOf(link) });
  if (status !== 200) return null;
  expect((await post("user", { password }, body.access_token, "PUT")).status).toBe(200);
  return (await post("token?grant_type=password", { email: body.user.email, password })).body.access_token as string;
}
const newCompany = (key: string, name: string, extra: object = {}) => ({
  request_key: `request-${key}`, name, industry: "clinic", gstin: null, timezone: "Asia/Kolkata", plan_id: "growth", seats: 6, trial_days: 14, modules: ["ai_insights", "minutes", "crm"],
  owner: { full_name: `Owner ${name}`, email: `owner@${key}.test`, mobile: "9810000001" }, ...extra,
});
const team = (key: string) => [
  { full_name: "Asha Rao", email: `asha@${key}.test`, mobile: "9810000002", role: "agent", team: "sales" },
  { full_name: "Bala Iyer", email: `bala@${key}.test`, mobile: "9810000003", role: "agent", team: "hr" },
  { full_name: "Mira Shah", email: `mira@${key}.test`, mobile: "9810000004", role: "manager", team: "sales" },
];

vi.setConfig({ testTimeout: 30_000 }); // a real database in memory: slow on a busy computer
beforeAll(async () => {
  project = await server();
  for (const [key, value] of Object.entries({ SUPABASE_URL: SITE, SUPABASE_SERVICE_ROLE_KEY: SERVICE, CALLFLOW_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"), OPENAI_API_KEY: "test", ELEVENLABS_API_KEY: "test", CRON_SECRET: "cron-secret", ELEVENLABS_WEBHOOK_ID: "", ELEVENLABS_WEBHOOK_SECRET: "", CALLINGFLOW_SUPABASE_URL: "", CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY: "", ELEVENLABS_KEYTERMS: "" })) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", project.fetchFrom(outside));
  for (const kind of ["log", "warn", "error"] as const) vi.spyOn(console, kind).mockImplementation((...args) => { logged.push(args.map(String).join(" ")); });
  await project.db.query("insert into auth.users values ($1, $2, now())", [staff.id, staff.email]);
  await project.db.query("insert into platform_admins values ($1, 'Gita')", [staff.id]);
  staffToken = (await project.signedIn(staff.email, "aal2")).access_token;
  staffWeak = (await project.signedIn(staff.email, "aal1")).access_token;
}, 60_000);
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("from nothing to a scored call", () => {
  it("only staff with a second step may create a client", async () => {
    expect((await call("platform/companies", "POST", null, newCompany("alpha", "Alpha"))).status).toBe(401);
    expect((await call("platform/companies", "POST", staffWeak, newCompany("alpha", "Alpha"))).status).toBe(403);
    expect((await call("platform/plans", "GET", staffToken)).body.plans).toHaveLength(3);
  });

  it.each(["alpha", "beta"])("staff create %s, its owner and its team", async (key) => {
    const name = key === "alpha" ? "Alpha Dental" : "Beta Dental";
    const made = await call("platform/companies", "POST", staffToken, newCompany(key, name));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const again = await call("platform/companies", "POST", staffToken, newCompany(key, name));
    expect(again.body.company_id).toBe(made.body.company_id);
    const added = await call("platform/companies/[id]/people", "POST", staffToken, { people: [...team(key), { ...team(key)[0], email: `copy@${key}.test`, full_name: "Copy Cat" }] }, { id: made.body.company_id });
    expect(added.body.results.map((r: any) => r.ok), JSON.stringify(added.body)).toEqual([true, true, true, false]);
    expect((await project.rows(`select 1 from auth.users where email = 'copy@${key}.test'`))).toHaveLength(0);
    const links = Object.fromEntries(added.body.results.filter((r: any) => r.ok).map((r: any) => [r.email.split("@")[0], r.link]));
    const company: Company = companies[key] = { id: made.body.company_id, link: again.body.owner_link, people: {}, token: {} };
    for (const [who, link] of Object.entries<string>({ owner: again.body.owner_link, ...links })) {
      expect(link).toMatch(/^https:\/\/callflow\.test\/set-password#t=/);
      company.token[who] = (await openLink(link, `${who}-password`))!;
      expect(company.token[who]).toBeTruthy();
      expect(await openLink(link, "stolen-later")).toBeNull();
    }
    const detail = (await call("platform/companies/[id]", "GET", staffToken, undefined, { id: company.id })).body;
    company.people = Object.fromEntries(detail.people.map((p: any) => [p.email.split("@")[0], p.agent_id]));
    expect(detail.steps.map((s: any) => `${s.key} ${s.state}`).slice(0, 3)).toEqual(["company done", "owner done", "defaults done"]);
  });

  it("a client's owner can't open the console", async () => {
    const { token } = companies.alpha;
    for (const [path, method] of [["platform/companies", "GET"], ["platform/companies", "POST"], ["platform/plans", "GET"], ["platform/plans", "PUT"], ["platform/companies/[id]", "GET"], ["platform/companies/[id]/people", "POST"], ["platform/companies/[id]/action", "POST"]])
      expect((await call(path, method, token.owner, {}, { id: companies.beta.id })).status, `${method} ${path}`).toBe(403);
  });

  it("everyone lands in their own company", async () => {
    for (const [key, { token, id }] of Object.entries(companies)) for (const who of ["owner", "asha", "mira"]) {
      const { body } = await app(token[who], "rpc/my_context", { method: "POST", body: "{}" });
      expect([body.company.id, body.role], `${key} ${who}`).toEqual([id, { owner: "owner", asha: "agent", mira: "manager" }[who]]);
    }
  });

  const now = Date.now();
  const upload = (device: string, id: string, extra: object = {}) => call("mobile/import", "POST", device, {
    external_id: id, started_at_ms: now - 600_000, duration_seconds: 95, direction: "incoming", remote_number: "+919999900001", remote_name: "Ravi", call_type: "answered",
    recording: { filename: `${id}.m4a`, content_type: "audio/mp4", size_bytes: 4000 }, ...extra,
  });
  const device: Record<string, string> = {};

  it("a phone uploads nothing until the company allows it", async () => {
    for (const key of ["alpha", "beta"]) device[key] = (await call("mobile/device-token", "POST", companies[key].token.asha)).body.token;
    expect((await call("mobile/work-numbers", "GET", device.alpha)).body).toMatchObject({ numbers: [], sync_all: false });
    expect((await upload(device.alpha, "one")).body.recording).toBe("ignored_not_work");
    expect(await project.rows("select 1 from call_recordings")).toHaveLength(0);
    // The owner marks the phone as the company's, in the app.
    const { token, people } = companies.alpha;
    expect((await app(token.asha, `sales_agents?id=eq.${people.asha}`, { method: "PATCH", body: '{"sync_all_calls":true}' })).body).not.toHaveLength(1);
    expect((await app(token.owner, `sales_agents?id=eq.${people.asha}`, { method: "PATCH", body: '{"sync_all_calls":true}' })).body).toHaveLength(1);
    expect((await call("mobile/work-numbers", "GET", device.alpha)).body.sync_all).toBe(true);
    // Beta allows every call for everybody instead.
    await project.db.query("update companies set upload_all_calls = true where id = $1", [companies.beta.id]);
    expect((await call("mobile/work-numbers", "GET", device.beta)).body.sync_all).toBe(true);
  });

  it("uploads the same call at both companies, each into its own folder", async () => {
    for (const key of ["alpha", "beta"]) {
      const ready = await upload(device[key], "one");
      expect(ready.body.recording, JSON.stringify(ready.body)).toBe("ready");
      expect(ready.body.upload.signed_url).toContain(companies[key].id);
      expect((await fetch(ready.body.upload.signed_url, { method: "PUT", body: new Uint8Array(4000) })).status).toBe(200);
      expect((await upload(device[key], "one", { finalize_recording: true, recording_status: "uploaded" })).body.recording).toBe("uploaded");
    }
    expect(await project.rows("select company_id::text c, count(*)::int n from call_recordings where upload_status = 'uploaded' and agent_id is not null group by 1")).toHaveLength(2);
  });

  it("a new phone that numbers its calls from the start again adds calls, and replaces none", async () => {
    const other = { started_at_ms: now - 86_400_000, remote_number: "+919999900001", recording: { filename: "new-phone.m4a", content_type: "audio/mp4", size_bytes: 4100 } };
    expect((await upload(device.alpha, "one")).body.recording).toBe("uploaded"); // the same call again
    expect((await upload(device.alpha, "one", other)).body.recording).toBe("ready"); // another call with the same number in the phone's list
    expect(await project.rows(`select upload_status s from call_recordings where company_id = '${companies.alpha.id}' order by started_at`)).toEqual([{ s: "pending" }, { s: "uploaded" }]);
    await project.db.query("delete from call_recordings where upload_status = 'pending'");
    await project.db.query("delete from telephony_cdr_records where started_at < now() - interval '12 hours'");
  });

  it("the AI job scores both, with each company's own knowledge, and counts the minutes once", async () => {
    await project.db.query("update company_ai_profile set about = 'ALPHA-SECRET knowledge' where company_id = $1", [companies.alpha.id]);
    await project.db.query("update company_ai_profile set about = 'BETA-SECRET knowledge' where company_id = $1", [companies.beta.id]);
    expect((await call("analytics/process-pending", "GET", "wrong")).status).toBe(401);
    const done = await job();
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const results = await project.rows("select company_id::text c, analysis_status s, analysis_error e, summary, lead_temperature t from telephony_call_analyses");
    expect(results, logged.join("\n")).toEqual([expect.anything(), expect.anything()]);
    for (const r of results as any[]) expect(r).toMatchObject({ s: "completed", e: null, summary: "Asked about implants." });
    expect(prompts.some((p) => p.includes("ALPHA-SECRET"))).toBe(true);
    expect(prompts.some((p) => p.includes("ALPHA-SECRET") && p.includes("BETA-SECRET"))).toBe(false);
    expect(prompts.join("\n")).not.toMatch(/\bELT\b/);
    await job();
    expect(await project.rows("select quantity::float q, unit from usage_events where kind = 'transcription'")).toEqual([{ q: expect.closeTo(95 / 60, 1), unit: "minute" }, { q: expect.closeTo(95 / 60, 1), unit: "minute" }]);
    expect(sent.elevenlabs).toBe(2);
    expect((await project.rows("select count(distinct company_id)::int n from call_tags"))[0].n).toBe(2);
    const row = (await call("platform/companies", "GET", staffToken)).body.companies.find((c: any) => c.id === companies.alpha.id);
    expect(row).toMatchObject({ people: 4, calls_7d: 1 });
    expect(row.minutes_used).toBeCloseTo(95 / 60, 1);
  });

  it("Asha, her manager and the owner see the call; Bala and all of Beta's people don't", async () => {
    const [{ id }] = await project.rows(`select id::text from call_recordings where company_id = '${companies.alpha.id}'`) as any;
    const see = async (token: string) => (await app(token, `telephony_call_analyses?recording_id=eq.${id}&select=summary`)).body.length;
    for (const who of ["asha", "mira", "owner"]) expect(await see(companies.alpha.token[who]), who).toBe(1);
    expect(await see(companies.alpha.token.bala)).toBe(0);
    for (const who of ["asha", "mira", "owner"]) expect(await see(companies.beta.token[who]), `beta ${who}`).toBe(0);
    // Through our own API too, where the database's rules don't help.
    const before = JSON.stringify(await project.rows(`select * from telephony_call_analyses where recording_id = '${id}'`));
    for (const who of ["asha", "mira", "owner"]) {
      expect((await call("analytics/retry", "POST", companies.beta.token[who], { recording_id: id, force: true })).status, who).toBe(404);
      expect((await call("analytics/tags", "POST", companies.beta.token[who], { recording_id: id, dimension: "call_type", tags: ["internal"] })).status, who).toBe(404);
    }
    expect((await call("analytics/retry", "POST", companies.alpha.token.bala, { recording_id: id })).status).toBe(403);
    expect((await call("analytics/tags", "POST", companies.alpha.token.mira, { recording_id: id, dimension: "call_type", tags: ["follow_up"] })).status).toBe(200);
    expect((await call("analytics/retry-failed", "POST", companies.alpha.token.mira)).status).toBe(403);
    expect((await call("analytics/client-tags", "POST", companies.alpha.token.bala, { lead_key: "9999900001", op: "set_stage", value: "won" })).status).toBe(403);
    expect((await call("analytics/client-tags", "POST", companies.alpha.token.asha, { lead_key: "9999900001", op: "set_stage", value: "won" })).status).toBe(200);
    expect(JSON.stringify(await project.rows(`select * from telephony_call_analyses where recording_id = '${id}'`))).toBe(before);
    expect(await project.rows(`select 1 from client_tag_overrides where company_id = '${companies.beta.id}'`)).toHaveLength(0);
    for (const who of ["owner", "mira"]) expect((await call("operations/health", "GET", companies.alpha.token[who])).body).toMatchObject({ ok: true, agents: { total: 3 } });
    expect((await call("operations/health", "GET", companies.alpha.token.asha)).status).toBe(403);
  });

  it("the app's own screens load for every role, and show only what that person may see", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    vi.stubEnv("VITE_SUPABASE_URL", SITE); vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "public");
    const [auth, telephony, leads, tags, queries] = await Promise.all([import("../../../src/lib/auth"), import("../../../src/lib/telephony"), import("../../../src/lib/leads"), import("../../../src/lib/tags"), import("../../../src/lib/queries")]);
    const { queryClient } = await import("../../../src/lib/liveData");
    const load = (query: any) => queryClient.fetchQuery({ ...query, retry: false });
    for (const [who, area, sees] of [["owner", "admin", 1], ["mira", "admin", 1], ["asha", "sales_agent", 1], ["bala", "sales_agent", 0]] as const) {
      const { user } = await auth.signInWithPassword(`${who}@alpha.test`, `${who}-password`) as any;
      expect([user.role, user.workspace.company.name], who).toEqual([area, "Alpha Dental"]);
      const calls = await queries.fetchNewestCalls(area === "admin" ? undefined : user.name);
      expect(calls.map((c) => [c.agent_name, c.recording?.upload_status, c.analysis?.analysis_status]), who).toEqual(sees ? [["Asha Rao", "uploaded", "completed"]] : []);
      const all = await Promise.all([telephony.recordingSummariesQuery, telephony.clientsQuery, telephony.routesQuery, telephony.teamsQuery, telephony.agentsQuery, telephony.routingStatusQuery, telephony.priorityTargetsQuery,
        telephony.callPreferenceQuery("Asha Rao"), leads.leadSignalsQuery, leads.leadAssignmentsQuery, leads.leadHistoryQuery("9999900001"), leads.leadCallsQuery("9999900001"), tags.tagDefsQuery, tags.tagRowsQuery, tags.clientOverridesQuery].map(load));
      expect(all[0], who).toHaveLength(sees);
      expect((all[12] as any[]).length, "tag names").toBeGreaterThan(10);
      expect(JSON.stringify(all)).not.toContain(companies.beta.id);
      if (sees) {
        const { id, storage_path } = calls[0].recording!;
        expect((await telephony.fetchAnalysisDetail(id)).transcript).toBeTruthy();
        expect(await telephony.createSignedRecordingUrl(storage_path!)).toContain("/object/sign/");
        await telephony.fetchCallMinutes(id);
      }
      await auth.signOut();
    }
    const [theirs] = await project.rows(`select storage_path from call_recordings where company_id = '${companies.beta.id}'`) as any;
    await auth.signInWithPassword("owner@alpha.test", "owner-password");
    await expect(telephony.createSignedRecordingUrl(theirs.storage_path)).rejects.toThrow();
    await auth.signOut();
    // What the app may change: its own web-pickup choice, and for the owner a name and a team.
    await auth.signInWithPassword("asha@alpha.test", "asha-password");
    await telephony.setAgentCallPreference("Asha Rao", true); await telephony.setAgentCallPreference("Asha Rao", false);
    await expect(telephony.updateAgent(companies.alpha.people.asha, { sync_all_calls: false })).rejects.toThrow();
    await auth.signOut();
    await auth.signInWithPassword("owner@alpha.test", "owner-password");
    await telephony.renameAgent(companies.alpha.people.asha, "Asha R"); await telephony.renameAgent(companies.alpha.people.asha, "Asha Rao");
    await telephony.updateAgent(companies.alpha.people.asha, { team: "sales" });
    await expect(telephony.updateAgent(companies.beta.people.asha, { team: "hr" })).rejects.toThrow();
    await auth.signOut();
    // Every request the app made was one the database knows: the stand-in refuses unknown tables and columns, and some screens hide errors.
    expect(project.refused.filter((r) => r.who === "app" && /PGRST|42703|42P01/.test(r.code))).toEqual([]);
  }, 30_000);

  it("an HR call becomes minutes, not a score", async () => {
    await project.db.query("update sales_agents set sync_all_calls = true where company_id = $1", [companies.alpha.id]);
    const bala = (await call("mobile/device-token", "POST", companies.alpha.token.bala)).body.token;
    const ready = await upload(bala, "hr", { remote_number: "+919999900002", started_at_ms: now - 6_000_000, recording: { filename: "hr.m4a", content_type: "audio/mp4", size_bytes: 5000 } });
    await fetch(ready.body.upload.signed_url, { method: "PUT", body: new Uint8Array(5000) });
    await upload(bala, "hr", { remote_number: "+919999900002", started_at_ms: now - 6_000_000, recording: { filename: "hr.m4a", content_type: "audio/mp4", size_bytes: 5000 }, finalize_recording: true, recording_status: "uploaded" });
    await job();
    expect(await project.rows("select summary from telephony_call_minutes")).toEqual([{ summary: "Weekly plan." }]);
    expect((await app(companies.alpha.token.mira, "telephony_call_minutes?select=summary")).body).toEqual([]); // the manager of another team
  });

  it("a paused client's phone keeps its calls, and comes back", async () => {
    const act = (body: object, id = companies.alpha.id) => call("platform/companies/[id]/action", "POST", staffToken, body, { id });
    expect((await act({ action: "suspend", reason: "" })).status).toBe(400);
    expect((await act({ action: "suspend", reason: "Unpaid" })).body.company.company.status).toBe("suspended");
    const second = { remote_number: "+919999900003", started_at_ms: now - 9_000_000 };
    expect((await upload(device.alpha, "two", second)).status).toBe(402);
    expect((await call("analytics/client-tags", "POST", companies.alpha.token.asha, { lead_key: "9999900001", op: "set_stage", value: "lost" })).status).toBe(402);
    expect((await act({ action: "resume", reason: "Paid" })).body.company.company.status).toBe("trial");
    expect((await upload(device.alpha, "two", second)).body.recording).toBe("ready");
    const beta = await call("platform/companies/[id]", "GET", staffToken, undefined, { id: companies.beta.id });
    const other = beta.body.people.find((p: any) => p.email === "asha@beta.test").user_id;
    expect((await act({ action: "new_link", user_id: other })).status).toBe(404);
  });

  it("when the trial is over nobody can start AI work", async () => {
    const [{ id }] = await project.rows(`select recording_id::text id from telephony_call_analyses where company_id = '${companies.alpha.id}' limit 1`) as any;
    const until = (await project.rows(`select access_until::text u from companies where id = '${companies.alpha.id}'`) as any)[0].u, before = { ...sent };
    await project.db.query("update companies set access_until = now() - interval '1 hour' where id = $1", [companies.alpha.id]);
    expect((await call("analytics/retry", "POST", companies.alpha.token.owner, { recording_id: id, force: true, retranscribe: true })).status).toBe(402);
    expect((await call("analytics/retry-failed", "POST", companies.alpha.token.owner)).status).toBe(402);
    expect(sent).toEqual(before);
    await project.db.query("update companies set access_until = $2 where id = $1", [companies.alpha.id, until]);
  });

  it("a new owner takes over and the old one is out, phone included", async () => {
    // This owner used to take calls, so a phone of theirs is still signed in.
    await project.db.query("update company_members set agent_id = null where company_id = $1 and email = 'mira@alpha.test'", [companies.alpha.id]);
    await project.db.query("update company_members set agent_id = $2 where company_id = $1 and role = 'owner'", [companies.alpha.id, companies.alpha.people.mira]);
    const phone = (await call("mobile/device-token", "POST", companies.alpha.token.owner)).body.token;
    expect((await call("mobile/work-numbers", "GET", phone)).status).toBe(200);
    const r = await call("platform/companies/[id]/action", "POST", staffToken, { action: "replace_owner", full_name: "New Owner", email: "new@alpha.test", mobile: "9810000009", reason: "Left the company" }, { id: companies.alpha.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const fresh = await openLink(r.body.link, "new-owner-password");
    expect((await app(fresh!, "rpc/my_context", { method: "POST", body: "{}" })).body).toMatchObject({ role: "owner", company: { id: companies.alpha.id } });
    expect((await app(companies.alpha.token.owner, "rpc/my_context", { method: "POST", body: "{}" })).body).toBeNull();
    companies.alpha.token.owner = fresh!;
    expect((await call("mobile/work-numbers", "GET", phone)).status).toBeGreaterThanOrEqual(401);
    expect((await call("mobile/device-token", "POST", phone)).status).toBeGreaterThanOrEqual(401);
  });

  it("someone who deletes their account loses the login and the phone; the calls stay", async () => {
    expect((await call("account/delete", "POST", companies.alpha.token.owner, { confirm: "DELETE" })).status).toBe(403);
    expect((await call("account/delete", "POST", device.alpha, { confirm: "DELETE" })).status).toBe(401);
    expect((await call("account/delete", "POST", companies.alpha.token.asha, { confirm: "DELETE" })).status).toBe(200);
    expect(await project.rows("select 1 from auth.users where email = 'asha@alpha.test'")).toHaveLength(0);
    expect((await upload(device.alpha, "three")).status).toBeGreaterThanOrEqual(401);
    expect(await project.rows(`select 1 from call_recordings where company_id = '${companies.alpha.id}' and agent_name = 'Asha Rao'`)).not.toHaveLength(0);
    expect((await call("mobile/work-numbers", "GET", device.beta)).status).toBe(200);
  });

  it("nothing secret was logged, and everything staff did is on record", async () => {
    expect(logged.join("\n")).not.toMatch(/action_link|set-password#t=|service-key|-password/);
    const actions = (await project.rows(`select action from audit_log where company_id = '${companies.alpha.id}'`)).map((r: any) => r.action);
    for (const word of [/created/, /suspend/, /resume/, /owner/]) expect(actions.some((a: string) => word.test(a)), String(word)).toBe(true);
    expect(JSON.stringify(await project.rows("select detail from audit_log"))).not.toMatch(/set-password|token/);
  });
});
