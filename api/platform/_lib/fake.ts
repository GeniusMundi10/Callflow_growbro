// A small stand-in for the database and the auth server, for tests. The real rules are SQL and are tested there; this
// copies only what the console routes lean on. Addresses are taken apart, not written out: guard.test.ts reads this file.
type Row = Record<string, any>;

export const SITE = "app.test";
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const bearerOf = (userId: string, aal = "aal2") => `h.${Buffer.from(JSON.stringify({ aal })).toString("base64url")}.${userId}`;
export const STAFF = id(1);

export function fakeServer() {
  let next = 100;
  const tables: Record<string, Row[]> = {
    platform_admins: [{ user_id: STAFF, full_name: "Staff One", active: true }],
    companies: [], company_members: [], audit_log: [], provisioning_steps: [], company_modules: [], subscriptions: [], industry_templates: [{ key: "clinic" }, { key: "general_sales" }],
    plans: [{ id: "starter", name: "Starter", active: true, modules: ["crm"] }],
  };
  const users: Row[] = [{ id: STAFF, email: "staff@growbro.test" }];
  const calls: { method: string; path: string; body: any }[] = [];
  /** Set to make the next request whose path contains `match` fail. */
  const faults: { match: string; status: number; body: Row }[] = [];
  const answer = (body: unknown, status = 200) => new Response(body === undefined ? "" : JSON.stringify(body), { status });
  const no = (message: string, hint?: string) => answer({ code: "P0001", message, hint }, 400);

  const addMember = (companyId: string, userId: string, p: Row) => {
    tables.company_members.push({ user_id: userId, company_id: companyId, role: p.role, full_name: p.full_name, email: p.email, mobile: p.mobile, active: true });
  };
  const rpc: Record<string, (a: Row) => Response> = {
    login_of: ({ p_email }) => answer(users.filter((u) => u.email === String(p_email).toLowerCase()).map((u) => ({
      user_id: u.id, company_id: tables.company_members.find((m) => m.user_id === u.id)?.company_id ?? null, is_staff: tables.platform_admins.some((a) => a.user_id === u.id),
    }))),
    create_company: ({ p }) => {
      let company = tables.companies.find((c) => c.request_key === p.request_key);
      if (!company) {
        company = { id: id(next++), name: p.name, request_key: p.request_key, status: "trial", access_until: null };
        tables.companies.push(company);
        const company_id = company.id;
        tables.subscriptions.push({ company_id, plan_id: p.plan_id, seats: p.seats, status: "trialing" });
        for (const key of ["company", "owner", "defaults", "team", "phone"]) tables.provisioning_steps.push({ company_id, key, state: key === "company" || key === "defaults" ? "done" : "pending", detail: null, error: null });
        tables.audit_log.push({ id: next++, company_id, action: "company_created", detail: p });
      }
      return answer({ company_id: company.id });
    },
    add_person: ({ p_company, p_user, p }) => {
      const member = tables.company_members.find((m) => m.user_id === p_user);
      if (member) return member.company_id === p_company && member.role === p.role && member.active ? answer({ added: false }) : no("This email already has a login.", "email");
      if (["agent", "manager"].includes(p.role) && !["sales", "hr", "ops"].includes(p.team)) return no("Choose a team.", "team");
      const seats = tables.subscriptions.find((s) => s.company_id === p_company)?.seats ?? 0;
      if (tables.company_members.filter((m) => m.company_id === p_company && m.active).length >= seats) return no("All seats are taken. Add seats first.", "seats");
      addMember(p_company, p_user, p);
      return answer({ added: true });
    },
    replace_owner: ({ p_company, p_user, p }) => {
      for (const m of tables.company_members) if (m.company_id === p_company && m.role === "owner") m.active = false;
      const member = tables.company_members.find((m) => m.user_id === p_user);
      if (member) Object.assign(member, { role: "owner", active: true });
      else addMember(p_company, p_user, { ...p, role: "owner" });
      return answer({});
    },
    company_people: ({ p_company }) => answer(tables.company_members.filter((m) => m.company_id === p_company)
      .map((m) => ({ ...m, last_sign_in_at: users.find((u) => u.id === m.user_id)?.last_sign_in_at ?? null }))),
    company_steps: ({ p_company }) => answer(tables.provisioning_steps.filter((s) => s.company_id === p_company)),
    company_rows: () => answer(tables.companies),
    company_detail: ({ p_company }) => {
      const company = tables.companies.find((c) => c.id === p_company);
      return answer(company ? { company, people: JSON.parse(JSON.stringify(tables.company_members.filter((m) => m.company_id === p_company))), steps: tables.provisioning_steps.filter((s) => s.company_id === p_company) } : null);
    },
    set_company_plan: () => answer(undefined, 204 as never),
    seed_company: () => answer(null),
    membership_of: () => answer([]),
  };

  const matches = (row: Row, params: URLSearchParams) => [...params].every(([key, value]) => {
    if (["select", "order", "limit", "on_conflict"].includes(key)) return true;
    const [, op, wanted] = /^(eq|neq|in)\.(.*)$/.exec(value) ?? [];
    if (op === "in") return wanted.slice(1, -1).split(",").includes(String(row[key]));
    return (String(row[key]) === wanted) === (op === "eq");
  });

  async function fetch(address: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(address);
    const [, area, , ...rest] = url.pathname.split("/");
    const path = rest.join("/");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: `${area}/${path}${url.search}`, body });
    const fault = faults.findIndex((f) => `${area}/${path}`.includes(f.match));
    if (fault >= 0) { const [{ status, body: said }] = faults.splice(fault, 1); return answer(said, status); }

    if (area === "auth") {
      if (path === "user") {
        const user = users.find((u) => u.id === new Headers(init.headers).get("Authorization")!.split(".")[2]);
        return user ? answer(user) : answer({}, 401);
      }
      if (path === "admin/users") {
        if (users.some((u) => u.email === body.email)) return answer({ code: 422, msg: "email exists" }, 422);
        const user = { id: id(next++), email: body.email };
        users.push(user);
        return answer(user);
      }
      if (path === "admin/generate_link") {
        if (!users.some((u) => u.email === body.email)) return answer({ msg: "no user" }, 404);
        return answer({ hashed_token: `token-${next++}`, action_link: "https://db.test/verify?token=ACTION-SECRET" });
      }
      if (method === "DELETE") {
        const userId = path.split("/")[2];
        users.splice(users.findIndex((u) => u.id === userId), 1);
        tables.company_members = tables.company_members.filter((m) => m.user_id !== userId);
        return answer({});
      }
    }
    if (path.startsWith("rpc/")) return rpc[path.slice(4)](body);
    const rows = tables[path] ?? [];
    if (method === "GET") return answer(rows.filter((row) => matches(row, url.searchParams)));
    if (method === "PATCH") {
      const hit = rows.filter((row) => matches(row, url.searchParams));
      for (const row of hit) Object.assign(row, body);
      return answer(hit);
    }
    const keys = url.searchParams.get("on_conflict")?.split(",");
    for (const row of [body].flat()) {
      const old = keys && rows.find((r) => keys.every((k) => r[k] === row[k]));
      if (old) Object.assign(old, row); else rows.push({ id: next++, ...row });
    }
    return answer(undefined, 201);
  }

  const login = (email: string, more: Row = {}) => { const user = { id: id(next++), email, ...more }; users.push(user); return user; };
  return { fetch, tables, users, calls, faults, login };
}
export type Fake = ReturnType<typeof fakeServer>;

/** Calls an endpoint the way the server does. */
export async function call(handler: (req: any, res: any) => Promise<unknown>, options: { method?: string; as?: string; body?: unknown; id?: string } = {}) {
  const out: { status: number; body: any } = { status: 0, body: undefined };
  const res: any = {
    statusCode: 200, headersSent: false, writableEnded: false,
    setHeader() {}, end() {},
    status(code: number) { out.status = code; return res; },
    json(body: unknown) { out.body = body; return res; },
  };
  const headers: Record<string, string> = { host: SITE };
  if (options.as) headers.authorization = `Bearer ${options.as}`;
  await handler({ method: options.method ?? "POST", headers, url: "/api/platform/x", query: options.id ? { id: options.id } : {}, body: options.body }, res);
  return out;
}
