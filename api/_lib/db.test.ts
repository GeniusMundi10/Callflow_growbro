import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyDb, scoped } from "./db.js";
import { mayActFor, requireMember, requirePlatform, type Member } from "./member.js";
import { route } from "./route.js";
import { decrypt, encrypt } from "./secrets.js";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => { vi.stubEnv("SUPABASE_URL", "https://db.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service"); vi.stubEnv("CALLFLOW_SECRETS_KEY", Buffer.alloc(32, 7).toString("base64")); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("companyDb keeps every request inside one company", () => {
  it("filters reads, updates and deletes, also when the query has an or", () => {
    expect(scoped(A, "call_recordings?or=(id.eq.1,id.eq.2)&select=*").path).toBe(`call_recordings?company_id=eq.${A}&or=(id.eq.1,id.eq.2)&select=*`);
    expect(scoped(A, "tasks").path).toBe(`tasks?company_id=eq.${A}`);
    expect(scoped(A, "tasks?id=eq.1", { method: "DELETE" }).path).toContain(`company_id=eq.${A}`);
    expect(scoped(A, "tasks?id=eq.1", { method: "PATCH", body: '{"title":"x"}' }).init.body).toBe(`{"title":"x","company_id":"${A}"}`);
  });
  it("stamps every inserted row and adds the company to the upsert key", () => {
    const one = scoped(A, "telephony_cdr_records?on_conflict=record_key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: '[{"record_key":"a"},{"record_key":"b"}]' });
    expect(one.path).toBe("telephony_cdr_records?on_conflict=company_id,record_key");
    expect(JSON.parse(String(one.init.body)).map((row: { company_id: string }) => row.company_id)).toEqual([A, A]);
  });
  it("refuses anything that tries to choose the company or slip past the filter", () => {
    for (const path of [`tasks?company_id=eq.${B}`, `tasks?company%5Fid=eq.${B}`, "rpc/reassign_lead", "../auth/v1/admin/users", "tasks/../companies"]) expect(() => scoped(A, path), path).toThrow();
    expect(() => scoped(A, "tasks", { method: "POST", body: `{"company_id":"${B}"}` })).toThrow("another company");
    expect(() => scoped(A, "tasks", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: "{}" })).toThrow("on_conflict");
    expect(() => scoped("", "tasks")).toThrow();
    // Nothing after "#" is sent, so a filter behind it would silently disappear.
    for (const method of ["GET", "PATCH", "DELETE"]) for (const value of [`${B}#`, `${B}\n`, `${B} `]) expect(() => scoped(A, `tasks?id=eq.${value}`, { method })).toThrow("escape");
    expect(scoped(A, `tasks?id=eq.${encodeURIComponent(`${B}#`)}`).path).toContain(`company_id=eq.${A}`);
    expect(() => scoped(A, "subscriptions?select=plan_id,plans(subscriptions(company_id))")).toThrow("one level");
    expect(() => scoped(A, "tasks?select=id,telephony_clients(display_name)&or=(id.eq.1,and(id.eq.2,title.eq.x))")).not.toThrow();
  });
  it("passes on a message our functions wrote for people, and nothing else the database says", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ code: "P0001", message: "Choose a team.", hint: "team" }, 400)).mockResolvedValueOnce(json({ code: "23505", message: "duplicate key in sales_agents" }, 409)));
    await expect(companyDb(A).rpc("add_person")).rejects.toMatchObject({ statusCode: 400, message: "Choose a team.", field: "team" });
    await expect(companyDb(A).rpc("add_person")).rejects.toMatchObject({ statusCode: 502, dbCode: "23505", message: expect.not.stringContaining("sales_agents") });
  });
  it("lets a manager act for their own team only", async () => {
    const team = vi.fn(async (_url: string) => json([]));
    vi.stubGlobal("fetch", team);
    const member = (role: "owner" | "manager" | "agent") => ({ role, agentId: "me", team: "sales", db: companyDb(A) }) as unknown as Member;
    expect([await mayActFor(member("owner"), null), await mayActFor(member("agent"), "me"), await mayActFor(member("agent"), "other"), await mayActFor(member("manager"), null)]).toEqual([true, true, false, false]);
    expect(team).not.toHaveBeenCalled();
    expect(await mayActFor(member("manager"), "other")).toBe(false);
    expect(team.mock.calls[0][0]).toContain(`sales_agents?company_id=eq.${A}&id=eq.other&team=eq.sales`);
  });
  it("only touches files in the company's own folder", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ signedURL: "/x", url: "/x" })));
    await expect(companyDb(A).signDownload("call-recordings", `${B}/a.m4a`)).rejects.toThrow("another company");
    await expect(companyDb(A).signUpload("call-recordings", `${A}/../${B}/a.m4a`)).rejects.toThrow("another company");
    await expect(companyDb(A).signDownload("call-recordings", `${A}/a.m4a`)).resolves.toContain("/x");
  });
});

describe("who is asking", () => {
  const token = (aal: string) => `h.${Buffer.from(JSON.stringify({ aal })).toString("base64url")}.s`;
  const req = (aal = "aal1", body: unknown = {}) => ({ headers: { authorization: `Bearer ${token(aal)}` }, body });
  const db = (member: object[], staff: object[] = []) => vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url.includes("/auth/v1/user") ? json({ id: "u1", email: "A@x.test" }) : json(url.includes("platform_admins") ? staff : member)));
  const row = (role: string, status = "active") => [{ company_id: A, role, agent_id: null, team: null, full_name: "Asha", can_write: status === "active", status }];

  it("takes the company from the login, not from the request", async () => {
    db(row("admin"));
    expect((await requireMember(req("aal1", { company_id: B }))).companyId).toBe(A);
  });
  it("refuses strangers, the wrong role, and changes while the account is paused", async () => {
    await expect(requireMember({ headers: {} })).rejects.toMatchObject({ statusCode: 401 });
    db([]); await expect(requireMember(req())).rejects.toMatchObject({ statusCode: 403 });
    db(row("agent")); await expect(requireMember(req(), { roles: ["owner", "admin"] })).rejects.toMatchObject({ statusCode: 403 });
    db(row("owner", "suspended")); await expect(requireMember(req(), { write: true })).rejects.toMatchObject({ statusCode: 402 });
    db(row("owner", "suspended")); await expect(requireMember(req())).resolves.toMatchObject({ role: "owner" });
  });
  it("lets GrowBro staff in only with a second factor, and no company member ever", async () => {
    db(row("owner")); await expect(requirePlatform(req("aal2"))).rejects.toMatchObject({ statusCode: 403 });
    db([], [{ full_name: "Staff" }]); await expect(requirePlatform(req("aal1"))).rejects.toMatchObject({ statusCode: 403, field: "mfa" });
    await expect(requirePlatform(req("aal2"))).resolves.toMatchObject({ fullName: "Staff" });
  });
});

describe("responses and secrets", () => {
  it("accepts changes from our own web address, whatever it is, and from the Android app, but no other site", async () => {
    vi.stubEnv("VERCEL", "1");
    const post = async (origin: string, host: string) => {
      const res: any = { statusCode: 200, setHeader() {}, status(code: number) { this.statusCode = code; return this; }, json() { return this; }, end() {} };
      await route({ POST: async () => ({ ok: true }) })({ method: "POST", headers: { origin, host }, url: "/api/x" }, res);
      return res.statusCode;
    };
    expect(await post("https://callflow.growbro.ai", "callflow.growbro.ai")).toBe(200);
    expect(await post("https://callflow-git-x.vercel.app", "callflow-git-x.vercel.app")).toBe(200);
    expect(await post("https://localhost", "callflow.growbro.ai")).toBe(200);
    for (const origin of ["https://evil.example", "https://callflow.growbro.ai.evil.example", "null"]) expect(await post(origin, "callflow.growbro.ai"), origin).toBe(403);
  });
  it("never shows database errors to the caller", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => json({ code: "42P01", message: "relation secret_table does not exist" }, 404)));
    let sent: any; const res: any = { setHeader() {}, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { sent = body; return this; } };
    await route({ GET: () => companyDb(A).query("tasks") })({ method: "GET", headers: {}, url: "/api/x" }, res);
    expect(res.statusCode).toBe(502); expect(JSON.stringify(sent)).not.toContain("secret_table");
  });
  it("encrypts provider keys and ties them to the company and the name", () => {
    const stored = encrypt(A, "plivo_token", "s3cret");
    expect(stored).not.toContain("s3cret"); expect(decrypt(A, "plivo_token", stored)).toBe("s3cret");
    expect(() => decrypt(B, "plivo_token", stored)).toThrow(); expect(() => decrypt(A, "other", stored)).toThrow();
  });
});
