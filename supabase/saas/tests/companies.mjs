// Two companies with the same names, numbers and files: neither may ever see or change the other's data. Builds the database
// from this repo alone on an in-memory Postgres; nothing outside this process is touched.
//   node supabase/saas/tests/companies.mjs            the test
//   node supabase/saas/tests/companies.mjs --faults   breaks the rules on purpose, one at a time: each must be noticed (--part 1/4 for a quarter)
//   node supabase/saas/tests/companies.mjs --speed    times the main queries with 20,000 calls
// Tables and functions come from the catalogue, so a new one is tested without editing this file. If it has no row for both
// companies the test fails and asks for one: add it to `fixture`.
import assert from "node:assert/strict";
import { FILES, SOURCES, database } from "./database.mjs";

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROLES = ["owner", "admin", "manager", "asha", "bala"];
const NOBODIES = ["anon", "unverified", "gone", "off", "staff", "stranger"];
const USERS = Object.fromEntries([...ROLES.map((r) => `a_${r}`), ...ROLES.map((r) => `b_${r}`), ...NOBODIES.slice(1)].map((name, i) => [name, uid(i + 1)]));
const REFUSED = "42501"; // "permission denied" and "row-level security" both carry it

async function build(sources = SOURCES) {
  const db = await database(sources);
  for (const [name, id] of Object.entries(USERS)) await db.query("insert into auth.users values ($1, $2, $3)", [id, `${name}@x.test`, name === "unverified" ? null : new Date()]);
  return db;
}

const newCompany = (key, name) => ({ request_key: key, name, industry: "clinic", gstin: null, timezone: "Asia/Kolkata", owner: { full_name: "Omar", email: "omar@x.test", mobile: "9000000009" }, plan_id: "growth", seats: 5, trial_days: 14, modules: ["ai_insights", "crm"], created_by: USERS.staff });

// ...11 only Asha. ...12 only Bala. ...13 both, nobody owns it. ...14 both, Bala owns it.
// ...15 only Bala, Asha owns it. ...16 nobody's call. Not customers, though both spoke to them: 03 Gone, a colleague who has
// changed number since; 09 the owner, who takes no calls; 01 one of the company's own lines.
const CALLS = { a11: ["Asha", 11], b12: ["Bala", 12], a13: ["Asha", 13], b13: ["Bala", 13], a14: ["Asha", 14], b14: ["Bala", 14], b15: ["Bala", 15], x16: [null, 16], a03: ["Asha", 0], b03: ["Bala", 0], a09: ["Asha", 0], b09: ["Bala", 0], a01: ["Asha", 0], b01: ["Bala", 0] };
const INTERNAL = { "03": "+919000000003", "09": "+919000000009", "01": "+918000000001" };

/** One company and at least one row in every table. Runs as the servers do. Every value is the same for both companies, except ids. */
async function fixture(db, prefix, name) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  await db.exec("set role service_role");
  const { company_id: company } = (await one("select public.create_company($1) as r", [newCompany(`key-${prefix}`, name)])).r;
  const insert = async (table, row) => {
    const keys = Object.keys(row);
    return one(`insert into ${table} (company_id, ${keys.join(", ")}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(", ")}) returning *`, [company, ...Object.values(row)]);
  };
  const agents = {};
  for (const [full, team, n] of [["Asha", "sales", 1], ["Bala", "ops", 2], ["Gone", "sales", 3], ["Unverified", "sales", 4]])
    agents[full] = (await insert("sales_agents", { full_name: full, mobile: `900000000${n}`, email: `${full}@x.test`, team })).id;
  const member = (user, role, full_name, extra = {}) => insert("company_members", { user_id: USERS[user], role, full_name, email: `${user}@x.test`, ...extra });
  await member(`${prefix}_owner`, "owner", "Omar");
  await member(`${prefix}_admin`, "admin", "Adil");
  await member(`${prefix}_manager`, "manager", "Mira", { team: "sales" });
  await member(`${prefix}_asha`, "agent", "Asha", { agent_id: agents.Asha });
  await member(`${prefix}_bala`, "agent", "Bala", { agent_id: agents.Bala });
  if (prefix === "a") {
    await member("gone", "agent", "Gone", { agent_id: agents.Gone });
    await member("off", "admin", "Off", { active: false });
    await member("unverified", "agent", "Unverified", { agent_id: agents.Unverified });
    await member("staff", "admin", "Staff"); // our own staff get no table access, even with a membership left over
    await db.query("insert into platform_admins values ($1, 'Staff')", [USERS.staff]);
  }
  await db.query("update sales_agents set active = false where id = $1", [agents.Gone]);

  const route = async (n, agent, mobile) => (await insert("telephony_routes", { did_e164: `+91800000000${n}`, source_name: `Line ${n}`, agent_id: agents[agent], agent_name: agent, agent_mobile: mobile })).id;
  const routes = [await route(1, "Asha", "9000000001"), await route(2, "Bala", "9000000002"), await route(3, "Bala", "9000000002")];
  await insert("phone_endpoints", { agent_id: agents.Asha, username: "asha_web" });
  const recordings = {};
  for (const [key, [agent, customer]] of Object.entries(CALLS)) {
    const number = customer ? `+9188888888${customer}` : INTERNAL[key.slice(1)];
    const mine = agent === "Bala" ? "+919000000002" : "+919000000001";
    const out = key.startsWith("b");
    await insert("telephony_cdr_records", { record_key: key, linked_id: key, direction: out ? "outbound" : "inbound", caller_number: out ? mine : number, destination: out ? number : mine, caller_name: customer ? `Customer ${customer}` : "Gone", agent_name: agent, source_name: "Website", started_at: new Date(Date.now() - 36e5) });
    const r = await insert("call_recordings", { linked_id: key, filename: `${key}.m4a`, caller_number: out ? mine : number, called_did: out ? number : mine, agent_name: agent, agent_number: mine, storage_path: `${company}/${key}.m4a`, upload_status: "uploaded", size_bytes: 5000, disposition: "ANSWERED" });
    recordings[key] = r.id;
    await insert("telephony_call_analyses", { recording_id: r.id, transcript: key, analysis_status: "completed", transcript_status: "completed", metric_evaluations: "[]" });
    await insert("telephony_call_minutes", { recording_id: r.id, summary: key });
    await insert("call_tags", { recording_id: r.id, dimension: "call_type", tag_key: "follow_up", source: "ai", note: key });
  }
  await db.query("update sales_agents set mobile = '9000000077' where id = $1", [agents.Gone]);
  const clients = Object.fromEntries((await db.query("select phone_key, id from telephony_clients where company_id = $1", [company])).rows.map((r) => [r.phone_key.slice(-2), r.id]));
  await db.query("update telephony_clients set assigned_agent_id = $1 where id = $2", [agents.Bala, clients[14]]);
  await db.query("update telephony_clients set assigned_agent_id = $1 where id = $2", [agents.Asha, clients[15]]);
  await insert("telephony_route_priority_targets", { route_id: routes[1], priority: 2, agent_id: agents.Asha, agent_name: "Asha", agent_mobile: "9000000001" });
  await insert("routing_change_requests", { route_id: routes[1], did_e164: "", requested_agent_id: agents.Bala });
  await insert("agent_call_preferences", { agent_name: "Asha", web_only: false });
  await insert("agent_call_preferences", { agent_name: "Bala", web_only: false });
  for (const key of ["8888888811", "8888888812"]) await insert("client_tag_overrides", { lead_key: key, dimension: "stage", tag_key: "won", action: "set" });
  await insert("lead_activities", { client_id: clients[11], kind: "note", body: "Called back" });
  await insert("lead_activities", { client_id: clients[12], kind: "note", body: "Called back" });
  await insert("tasks", { client_id: clients[11], agent_id: agents.Asha, title: "Asha's task", due_at: new Date() });
  await insert("tasks", { client_id: clients[12], agent_id: agents.Bala, title: "Bala's task", due_at: new Date() });
  await insert("company_secrets", { name: "plivo_token", ciphertext: "x" });
  await insert("support_grants", { requested_by: USERS.staff, reason: "Upload problem" });
  await insert("usage_events", { kind: "transcription", source_key: "job-1", quantity: 12.5, unit: "minute" });
  await insert("billing_events", { id: `evt_${prefix}`, type: "payment" });
  await db.exec("reset role");
  for (const key of Object.keys(CALLS)) await db.query("insert into storage.objects (bucket_id, name) values ('call-recordings', $1)", [`${company}/${key}.m4a`]);
  return { company, agents, clients, routes, recordings };
}

async function runTest(sources, { quick = false } = {}) {
  const db = await build(sources);
  let checks = 0;
  const ok = (condition, message) => { checks += 1; assert.ok(condition, message); };
  const same = (actual, expected, message) => { checks += 1; assert.deepEqual(actual, expected, message); };
  const rowsOf = async (sql, params) => (await db.query(sql, params)).rows;

  // ---- Every table and function, from the catalogue -----------------------------------------------------------------
  const relations = (await rowsOf(`select c.relname as name, c.relkind = 'v' as view, c.relrowsecurity as rls, coalesce(c.reloptions::text, '') as options,
      array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' order by a.attnum) as columns,
      (select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and has_column_privilege('authenticated', c.oid, a.attnum, 'update') order by a.attnum limit 1) as editable,
      (select a.attnotnull from pg_attribute a where a.attrelid = c.oid and a.attname = 'company_id') as required
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by 1`))
    .map((r) => ({ ...r, key: r.name === "companies" ? "id" : r.columns.includes("company_id") ? "company_id" : null }));
  const tables = relations.filter((r) => !r.view);
  same(relations.filter((r) => !r.key).map((r) => r.name), ["industry_templates", "plans", "platform_admins"], "tables without company_id");
  same(tables.filter((r) => r.key === "company_id" && !r.required).map((r) => r.name), ["audit_log", "billing_events"], "tables where the company may be missing");
  for (const t of tables) ok(t.rls, `${t.name}: row level security is off`);
  for (const v of relations.filter((r) => r.view)) ok(/security_invoker=(true|on)/.test(v.options), `${v.name}: a view must use the reader's rights (security_invoker)`);
  const noCompany = (list, what) => same(list.map((r) => Object.values(r).join(": ")), [], what);
  noCompany(await rowsOf(`select conrelid::regclass::text as t, conname from pg_constraint k where contype = 'f' and connamespace = 'public'::regnamespace and confrelid <> 'companies'::regclass
    and exists (select 1 from pg_attribute where attrelid = confrelid and attname = 'company_id') and not exists (
      select 1 from unnest(conkey, confkey) x(a, b) join pg_attribute l on l.attrelid = conrelid and l.attnum = x.a join pg_attribute r on r.attrelid = confrelid and r.attnum = x.b where l.attname = 'company_id' and r.attname = 'company_id')`), "links between tables without company_id");
  noCompany(await rowsOf(`select i.indexrelid::regclass::text as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attname = 'company_id'
    where i.indrelid::regclass::text not like 'pg_%' and a.attnum <> i.indkey[0] and not i.indisunique`), "indexes that don't start with company_id");
  noCompany(await rowsOf(`select tablename, policyname from pg_policies where schemaname = 'public' and tablename <> 'plans'
    and (roles <> '{authenticated}' or coalesce(qual, with_check) !~ 'my_(open_)?company\\(\\)' or coalesce(with_check, qual) !~ 'my_(open_)?company\\(\\)')`), "rules without a company check");
  noCompany(await rowsOf(`select a.attrelid::regclass::text as t from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and a.attname = 'company_id'
    and (has_column_privilege('authenticated', c.oid, a.attnum, 'insert') or has_column_privilege('authenticated', c.oid, a.attnum, 'update'))`), "tables where the app may send a company_id");
  noCompany(await rowsOf(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and not coalesce(proconfig, '{}') @> array['search_path=""']`), "functions with the owner's rights and no fixed search_path");
  noCompany(await rowsOf(`select c.relname, p from pg_class c, unnest(array['select', 'insert', 'update', 'references']) p where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p', 'm') and (has_table_privilege('anon', c.oid, p) or has_any_column_privilege('anon', c.oid, p))
    union all select c.relname, p from pg_class c, unnest(array['delete', 'truncate']) p where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p', 'm') and has_table_privilege('anon', c.oid, p)`), "tables open to the public key");
  noCompany(await rowsOf(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('anon', oid, 'execute')`), "functions open to the public key");
  await db.exec("begin; create table made_later (id int); create function made_later() returns int language sql as 'select 1'");
  noCompany(await rowsOf(`select r from unnest(array['anon', 'authenticated']) r where has_table_privilege(r, 'made_later', 'select, insert, update, delete') or has_function_privilege(r, 'made_later()', 'execute')`), "a table or function added later is open");
  await db.exec("rollback");
  same((await rowsOf("select tablename::text as t from pg_publication_tables where pubname = 'supabase_realtime' order by 1")).map((r) => r.t),
    ["agent_call_preferences", "call_change_feed", "call_recordings", "routing_change_requests", "tasks", "telephony_call_analyses", "telephony_clients", "telephony_routes"], "live updates");
  same(await rowsOf("select pubdelete, pubtruncate from pg_publication where pubname = 'supabase_realtime'"), [{ pubdelete: false, pubtruncate: false }], "live updates never announce a delete: row rules don't cover it");

  // ---- Two companies --------------------------------------------------------------------------------------------------
  const A = await fixture(db, "a", "Alpha");
  const B = await fixture(db, "b", "Beta");
  const scoped = relations.filter((r) => r.key);
  const sample = {}; // one row of each company in every table
  for (const t of scoped) for (const [label, c] of [["a", A], ["b", B]]) {
    const [row] = await rowsOf(`select to_jsonb(t) as r from ${t.name} t where ${t.key} = $1 limit 1`, [c.company]);
    ok(row, `${t.name}: the test has no row for company ${label.toUpperCase()}, so it proves nothing. Add one to fixture().`);
    (sample[t.name] ??= {})[label] = row.r;
  }

  /** Runs `work` as somebody. Every query is undone again. open: also give the app every table, so only the row rules protect the data. */
  async function as(who, work, { open = false } = {}) {
    const role = ["anon", "service_role"].includes(who) ? who : "authenticated";
    return db.transaction(async (tx) => {
      if (open) await tx.exec(`grant all on all tables in schema public to ${role}`);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(role === "authenticated" ? { role, sub: USERS[who] } : { role })]);
      await tx.exec(`set local role ${role}`);
      const q = async (sql, params = [], after) => {
        await tx.exec("savepoint q");
        try {
          const r = await tx.query(sql, params);
          if (after) { await tx.exec("reset role"); await after(tx, r); }
          return { rows: r.rows, changed: r.affectedRows ?? 0 };
        } catch (e) {
          if (e instanceof assert.AssertionError) throw e;
          return { error: e.message, code: e.code, rows: [], changed: 0 };
        } finally { await tx.exec("rollback to savepoint q"); }
      };
      const result = await work(q);
      await tx.rollback();
      return result;
    });
  }
  const blocked = (r, message) => ok(r.error ? r.code === REFUSED : r.changed === 0 && r.rows.length === 0, `${message} -> ${r.error ?? `${r.changed} changed, ${r.rows.length} rows`}`);

  async function tries(who, open) {
    const nobody = !who.startsWith("a_");
    await as(who, async (q) => {
      for (const t of relations) {
        const label = `${who}${open ? " (table opened)" : ""} ${t.name}`;
        const where = nobody || !t.key ? "true" : `${t.key} = '${B.company}'`;
        if (nobody || t.key) blocked(await q(`select * from ${t.name} where ${where}`), `${label}: read`);
        if (t.view) continue;
        blocked(await q(`delete from ${t.name} where ${where}`), `${label}: delete`);
        const column = (open ? null : t.editable) ?? t.columns[1];
        blocked(await q(`update ${t.name} set ${column} = ${column} where ${where}`), `${label}: change`);
        if (!t.key) continue;
        const copy = `insert into ${t.name} (${t.columns.join(", ")}) overriding system value select ${t.columns.join(", ")} from jsonb_populate_record(null::${t.name}, $1)`;
        const added = await q(copy, [sample[t.name][nobody ? "a" : "b"]]);
        ok(added.code === REFUSED, `${label}: add a row -> ${added.error ?? "allowed"}`);
        if (!nobody) blocked(await q(`update ${t.name} set ${t.key} = '${B.company}' where ${t.key} = '${A.company}'`), `${label}: move a row to B`);
      }
      const files = nobody ? "true" : `name like '${B.company}/%'`;
      blocked(await q(`select name from storage.objects where ${files}`), `${who}: read files`);
      blocked(await q(`delete from storage.objects where ${files}`), `${who}: delete files`);
      blocked(await q(`update storage.objects set name = name where ${files}`), `${who}: change files`);
      for (const c of [A, B]) blocked(await q("insert into storage.objects (bucket_id, name) values ('call-recordings', $1)", [`${c.company}/new.m4a`]), `${who}: add a file`);
    }, { open });
  }
  for (const who of [...ROLES.map((r) => `a_${r}`), ...NOBODIES]) for (const open of quick ? [false] : [false, true]) await tries(who, open);

  // ---- Every function the app may run, with both companies' ids -----------------------------------------------------
  const functions = await rowsOf(`select p.proname as name, array(select format_type(t, null) from unnest(p.proargtypes) t) as args from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
  const everything = `select md5(concat_ws('#', ${tables.filter((t) => t.key).map((t) => `(select string_agg(t::text, '|' order by t::text) from ${t.name} t where ${t.key} = '${B.company}')`).join(", ")})) as h`;
  const [{ h: untouched }] = await rowsOf(everything);
  const uuids = async (c) => new Set((await Promise.all(tables.filter((t) => t.key).map((t) => rowsOf(`select t::text as v from ${t.name} t where ${t.key} = $1`, [c])))).flat().flatMap((r) => r.v.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []));
  const inA = await uuids(A.company);
  const onlyB = [...await uuids(B.company)].filter((id) => !inA.has(id));
  const target = (agent) => JSON.stringify([{ agent_id: agent, ring_seconds: 20, enabled: true }]);
  const VALUES = {
    uuid: [A.agents.Asha, A.routes[0], B.company, B.agents.Asha, B.agents.Bala, B.routes[0], B.clients[14], B.recordings.a11],
    text: ["+918888888814"], jsonb: [target(A.agents.Asha), target(B.agents.Asha)], integer: [1], boolean: [true],
  };
  for (const f of functions) {
    const combos = f.args.reduce((all, type) => { assert.ok(VALUES[type], `${f.name}: add a value for ${type} to VALUES`); return all.flatMap((c) => VALUES[type].map((v) => [...c, v])); }, [[]]);
    for (const who of ["a_owner", "a_manager", "a_asha"]) await as(who, async (q) => {
      for (const args of combos) await q(`select * from ${f.name}(${f.args.map((t, i) => `$${i + 1}::${t}`).join(", ")})`, args, async (tx, r) => {
        const text = JSON.stringify(r.rows);
        const leak = onlyB.find((id) => text.includes(id) && !JSON.stringify(args).includes(id));
        ok(!leak, `${who} ${f.name}(${args}) returned ${leak} of company B`);
        same((await tx.query(everything)).rows[0].h, untouched, `${who} ${f.name}(${args}) changed company B`);
      });
    });
    for (const who of NOBODIES) await as(who, async (q) => {
      const r = await q(`select * from ${f.name}(${f.args.map((t, i) => `$${i + 1}::${t}`).join(", ")})`, combos[0]);
      if (f.name !== "phone_key" && !(who === "staff" && f.name === "my_context")) ok(r.error || r.rows.every((x) => Object.values(x).every((v) => v === null)), `${who} ran ${f.name}: ${JSON.stringify(r.rows)}`);
    });
  }

  // ---- Roles inside a company ---------------------------------------------------------------------------------------
  const sees = async (who, sql, expected) => as(who, async (q) => { const r = await q(sql); same(r.error ?? r.rows.map((x) => String(Object.values(x)[0])).sort(), [...expected].sort(), `${who}: ${sql}`); });
  const allowed = async (who, sql, params) => as(who, async (q) => { const r = await q(sql, params); ok(!r.error && (r.changed || r.rows.length), `${who} should be allowed: ${sql} -> ${r.error ?? "nothing changed"}`); return r; });
  const refused = async (who, sql, params) => as(who, async (q) => { const r = await q(sql, params); ok(r.error ? r.code === REFUSED || r.code === "P0001" : !r.changed && !r.rows.length, `${who} should be refused: ${sql} -> ${r.error ?? "allowed"}`); });
  const everyone = ROLES.map((r) => `a_${r}`);
  const staffless = async (people, sql, params) => { for (const who of everyone) await (people.includes(who) ? allowed : refused)(who, sql, params); };
  const BOSS = ["a_owner", "a_admin"];

  const mine = { a_owner: Object.keys(CALLS), a_admin: Object.keys(CALLS), a_manager: ["a11", "a13", "a14", "a03", "a09", "a01"], a_asha: ["a11", "a13", "b13", "a14", "b15", "a03", "a09", "a01"], a_bala: ["b12", "a13", "b13", "a14", "b14", "b15", "b03", "b09", "b01"] };
  for (const who of everyone) {
    for (const sql of ["select record_key from telephony_cdr_records", "select linked_id from call_recordings", "select transcript from telephony_call_analyses", "select summary from telephony_call_minutes",
      "select note from call_tags", "select note from call_tags_effective", "select record_key from call_change_feed", "select replace(split_part(name, '/', 2), '.m4a', '') from storage.objects"]) await sees(who, sql, mine[who]);
  }
  const lead = "select right(phone_key, 2) from telephony_clients";
  for (const who of BOSS) await sees(who, lead, ["11", "12", "13", "14", "15", "16"]); // the company's own numbers never became leads
  await sees("a_manager", lead, ["11", "12", "13", "15", "16"]);
  await sees("a_asha", lead, ["11", "13", "15"]);
  await sees("a_bala", lead, ["12", "13", "14"]);
  await sees("a_asha", "select lead_key from client_tag_overrides", ["8888888811"]);
  await sees("a_asha", "select title from tasks", ["Asha's task"]);
  await sees("a_manager", "select title from tasks", ["Asha's task"]);
  await sees("a_owner", "select title from tasks", ["Asha's task", "Bala's task"]);
  await sees("a_asha", "select body from lead_activities where kind = 'note'", ["Called back"]);
  await sees("a_asha", "select agent_name from agent_call_preferences", ["Asha"]);
  await sees("a_asha", "select right(phone_number, 2) from lead_assignment_history", ["15"]);
  await sees("a_asha", "select right(phone_number, 2) from lead_assignments()", ["14", "15"]); // 14 is Bala's: she must see it is taken
  await sees("a_asha", "select did_e164 from telephony_routes", ["+918000000001", "+918000000002", "+918000000003"]);
  await sees("a_asha", "select email from company_members", ["a_asha@x.test"]);
  await sees("a_admin", "select name from companies", ["Alpha"]);
  await sees("a_owner", "select id from plans", ["growth", "scale", "starter"]);
  for (const sql of ["select id from plans", "select status from subscriptions"]) await sees("a_admin", sql, []);
  for (const sql of ["select name from companies", "select about from company_ai_profile", "select reason from support_grants"]) for (const who of ["a_manager", "a_asha"]) await sees(who, sql, []);
  for (const t of ["company_secrets", "usage_events", "billing_events", "audit_log", "provisioning_steps", "company_phone", "phone_endpoints", "own_numbers", "platform_admins", "industry_templates"]) await refused("a_owner", `select * from ${t}`);

  // Owner and admin only.
  for (const sql of [
    "update sales_agents set mobile = '9111111111', team = 'ops', active = true, sync_all_calls = true where full_name = 'Asha'",
    "update telephony_routes set website_number = '+918041201200' where did_e164 = '+918000000001'",
    "insert into pipeline_stages (key, label, sort, kind) values ('visit', 'Visit', 25, 'open')", "update pipeline_stages set label = 'Fresh' where key = 'new'", "delete from pipeline_stages where key = 'lost'",
    "insert into call_tag_defs (dimension, key, label) values ('service_line', 'dental', 'Dental')", "update call_tag_defs set active = false where key = 'other'", "delete from call_tag_defs where key = 'escalate'",
    "insert into teams (key, name) values ('field', 'Field')", "update teams set minutes_mode = true where key = 'sales'", "delete from teams where key = 'hr'",
    "update company_ai_profile set about = 'Dental clinic', status = 'approved'",
  ]) await staffless(BOSS, sql);
  await staffless(BOSS, "select rename_agent($1, 'Asha Rao') as done from generate_series(1, 1)", [A.agents.Asha]);
  await staffless(BOSS, "select save_telephony_route_priority_targets($1, $2)", [A.routes[0], target(A.agents.Bala)]);
  for (const sql of ["delete from sales_agents", "insert into sales_agents (full_name, mobile) values ('New', '9')", "update sales_agents set full_name = 'X'", "update telephony_routes set agent_name = 'X'", "delete from call_recordings",
    "update companies set upload_all_calls = true", "update company_members set role = 'owner'", "update company_modules set enabled = true", "update subscriptions set seats = 99", "update telephony_clients set suggested_stage = 'won'"]) await refused("a_owner", sql);

  // Leads: who may change what, and only a manager or above decides who owns one.
  const by = (n) => `where phone_key = '88888888${n}'`;
  await staffless(everyone, `update telephony_clients set display_name = 'N', company_name = 'C', email = 'e', source = 's', stage_key = 'qualified', value_paise = 5, next_follow_up_at = now(), notes = 'n', lost_reason = 'l' ${by(13)}`);
  await staffless([...BOSS, "a_manager", "a_asha"], `update telephony_clients set notes = 'n' ${by(11)}`);
  await staffless([...BOSS, "a_bala"], `update telephony_clients set notes = 'n' ${by(14)}`);
  await staffless([...BOSS, "a_manager"], `update telephony_clients set assigned_agent_id = $1 ${by(13)}`, [A.agents.Asha]);
  await staffless(BOSS, `update telephony_clients set assigned_agent_id = $1 ${by(13)}`, [A.agents.Bala]); // Bala isn't in the manager's team
  await staffless([...BOSS, "a_manager"], "select reassign_lead('+918888888811', $1)", [A.agents.Asha]);
  await staffless(BOSS, "select reassign_lead('+918888888811', $1)", [A.agents.Bala]);
  await staffless(BOSS, "select reassign_lead('+918888888814', $1)", [A.agents.Asha]); // Bala's lead
  await refused("a_owner", "select reassign_lead('+918888888811', $1)", [B.agents.Asha]);
  const typed = "insert into telephony_clients (phone_number, assigned_agent_id) values ('+91 77777 77777', $1) returning assigned_agent_id, stage_key";
  same((await allowed("a_asha", typed, [null])).rows[0], { assigned_agent_id: A.agents.Asha, stage_key: "new" }, "a lead an agent types in is theirs");
  await refused("a_asha", typed, [A.agents.Bala]);
  // A colleague's own number, claimed as a lead, still doesn't open the calls with that colleague.
  await db.query("insert into telephony_clients (company_id, phone_number, assigned_agent_id) values ($1, '9000000003', $2)", [A.company, A.agents.Asha]);
  await sees("a_asha", "select record_key from telephony_cdr_records", mine.a_asha);
  await db.query("delete from telephony_clients where phone_key = '9000000003'");
  const note = "insert into lead_activities (client_id, kind, body) values ($1, $2, 'x') returning author, created_by";
  same((await allowed("a_asha", note, [A.clients[11], "note"])).rows[0], { author: "Asha", created_by: USERS.a_asha }, "a note is signed by the login");
  await refused("a_asha", note, [A.clients[12], "note"]); await refused("a_asha", note, [A.clients[11], "owner"]); await refused("a_asha", "delete from lead_activities");
  const task = "insert into tasks (client_id, agent_id, title, due_at) values ($1, $2, 'Call', now())";
  await staffless([...BOSS, "a_manager", "a_asha"], task, [A.clients[11], A.agents.Asha]);
  await staffless([...BOSS, "a_bala"], task, [null, A.agents.Bala]);
  await refused("a_asha", task, [A.clients[12], A.agents.Asha]);
  await staffless([...BOSS, "a_manager", "a_asha"], "update tasks set done_at = now() where title = $1", ["Asha's task"]);
  await refused("a_asha", "update tasks set agent_id = $1", [A.agents.Bala]);

  // An agent's own switches and lines.
  const prefer = "insert into agent_call_preferences (agent_name, web_only) values ($1, true) on conflict (company_id, agent_name) do update set agent_name = excluded.agent_name, web_only = excluded.web_only";
  await staffless(["a_asha"], prefer, ["Asha"]);
  const line = "insert into routing_change_requests (route_id, did_e164, requested_agent_id, requested_agent_name, requested_delivery_mode, status, requested_by) values ($1, 'x', $2, 'x', $3, 'pending', 'app')";
  await staffless([...BOSS, "a_asha"], line, [A.routes[0], A.agents.Asha, "web"]);
  await staffless([...BOSS, "a_asha", "a_bala"], line, [A.routes[1], A.agents.Bala, "mobile"]); // Asha is a fallback on Bala's line: she may re-apply it as it is
  await staffless([...BOSS, "a_bala"], line, [A.routes[2], A.agents.Bala, "mobile"]);
  await staffless(BOSS, line, [A.routes[0], A.agents.Bala, "mobile"]);
  await refused("a_owner", line, [A.routes[0], A.agents.Bala, "web"]); // no browser extension
  await refused("a_owner", line, [A.routes[0], A.agents.Gone, "mobile"]);

  // ---- What the functions do ------------------------------------------------------------------------------------------
  const run = (who, steps) => as(who, async (q) => { // steps share one connection: chain them in one statement list
    let out; const done = await q("select 1", [], async (tx) => { await tx.exec(`set local role ${who === "service_role" ? who : "authenticated"}`); out = await steps(async (sql, params) => (await tx.query(sql, params)).rows, tx); });
    assert.ok(!done.error, `a step failed, so the checks after it never ran: ${done.error}`); return out; });

  const [context] = (await as("a_asha", (q) => q("select my_context() as c"))).rows;
  same(context.c, { platform: false, company: { id: A.company, name: "Alpha", status: "trial", access_until: context.c.company.access_until, upload_all_calls: false, timezone: "Asia/Kolkata" }, role: "agent", agent_id: A.agents.Asha, full_name: "Asha", team: "sales", modules: ["ai_insights", "crm"] }, "my_context, agent");
  same((await as("staff", (q) => q("select my_context() as c"))).rows[0].c, { platform: true, company: null, role: null, agent_id: null, full_name: "Staff", team: null, modules: [] }, "my_context, staff");

  same((await rowsOf("select body, author from lead_activities where client_id = $1 and kind = 'owner'", [A.clients[14]])), [{ body: "Owner changed from nobody to Bala", author: null }], "changing the owner writes one line");
  await run("a_owner", async (sql) => {
    await sql("select reassign_lead('08888888814', $1, 'desk')", [A.agents.Asha]);
    same(await sql("select from_agent_id, to_agent_id, assigned_by from lead_assignment_history where phone_key = '8888888814' order by created_at desc, (from_agent_id is null) limit 1"), [{ from_agent_id: A.agents.Bala, to_agent_id: A.agents.Asha, assigned_by: "desk" }], "reassign_lead history");
    await sql(`update telephony_clients set stage_key = 'won' ${by(14)}`);
    same((await sql("select kind, body, author from lead_activities where client_id = $1 and author is not null order by kind", [A.clients[14]])), [{ kind: "owner", body: "Owner changed from Bala to Asha", author: "Omar" }, { kind: "stage", body: "Stage changed from New to Won", author: "Omar" }], "timeline");
  });
  await run("a_owner", async (sql) => {
    const [{ r }] = await sql("select save_telephony_route_priority_targets($1, $2) as r", [A.routes[1], JSON.stringify([{ agent_id: A.agents.Asha, ring_seconds: 25 }, { agent_id: A.agents.Bala }])]);
    same({ ...r, request_id: null }, { request_id: null, route_id: A.routes[1], target_count: 2 }, "ring order result");
    same(await sql("select priority, agent_name, ring_seconds from telephony_route_priority_targets where route_id = $1 order by 1", [A.routes[1]]), [{ priority: 1, agent_name: "Asha", ring_seconds: 25 }, { priority: 2, agent_name: "Bala", ring_seconds: 15 }], "ring order");
    same(await sql("select agent_id, agent_mobile from telephony_routes where id = $1", [A.routes[1]]), [{ agent_id: A.agents.Asha, agent_mobile: "9000000001" }], "the line changed at once");
    same(await sql("select status, previous_agent_name, requested_agent_name from routing_change_requests where id = $1", [r.request_id]), [{ status: "applied", previous_agent_name: "Bala", requested_agent_name: "Asha" }], "the request is stored as applied");
    same(await sql("select agent_name, effective_to is null as open from telephony_route_history where route_id = $1 order by effective_to nulls last", [A.routes[1]]), [{ agent_name: "Bala", open: false }, { agent_name: "Asha", open: true }], "line history");
  });
  // Asha is second on Bala's line. Choosing the browser and re-applying the line, as the app does, changes how she rings there.
  await run("a_asha", async (sql) => {
    const rings = async (web, mode, name, message) => {
      await sql(prefer.replace("true", String(web)), ["Asha"]); await sql(line, [A.routes[1], A.agents.Bala, "mobile"]);
      same(await sql("select delivery_mode, web_username from telephony_route_priority_targets where route_id = $1 and priority = 2", [A.routes[1]]), [{ delivery_mode: mode, web_username: name }], message);
    };
    await rings(true, "web", "asha_web", "a fallback rings in the browser"); await rings(false, "mobile", null, "and on the mobile again");
  });
  // The server and the database agree on who a login is.
  for (const who of [...everyone, ...NOBODIES.slice(1)]) {
    const mineIs = (await as(who, (q) => q("select my_company() as company_id, my_role() as role, my_agent() as agent_id, my_team() as team"))).rows[0];
    const [server] = (await as("service_role", (q) => q("select company_id, role, agent_id, team from membership_of($1)", [USERS[who]]))).rows;
    same(server ?? { company_id: null, role: null, agent_id: null, team: null }, mineIs, `${who}: membership_of and my_*() differ`);
  }
  await run("a_admin", async (sql, tx) => {
    await sql("select rename_agent($1, '  Asha   Rao ')", [A.agents.Asha]);
    await tx.exec("reset role");
    for (const [t, name, id] of [["sales_agents", "full_name", "id"], ["company_members", "full_name", "agent_id"], ["telephony_cdr_records", "agent_name", "agent_id"], ["call_recordings", "agent_name", "agent_id"], ["telephony_routes", "agent_name", "agent_id"], ["telephony_route_history", "agent_name", "agent_id"], ["telephony_route_priority_targets", "agent_name", "agent_id"], ["agent_call_preferences", "agent_name", "agent_id"]])
      same((await tx.query(`select distinct ${name} as n from ${t} where ${id} = $1`, [A.agents.Asha])).rows, [{ n: "Asha Rao" }], `rename: ${t}`);
  });
  // A role or a login changes the moment the row does.
  await run("a_admin", async (sql, tx) => {
    const calls = async (who) => { await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USERS[who] })]); return Number((await sql("select count(*) as n from telephony_cdr_records"))[0].n); };
    const active = async (value) => { await calls("a_admin"); await sql("update sales_agents set active = $1 where full_name = 'Asha'", [value]); };
    // The test company has more people than seats; switching somebody back on needs a free one.
    await tx.exec("reset role"); await tx.query("update subscriptions set seats = 7 where company_id = $1", [A.company]); await tx.exec("set local role authenticated");
    same(await calls("a_asha"), 8, "before"); await active(false);
    same(await calls("a_asha"), 0, "switched off"); await active(true);
    same(await calls("a_asha"), 8, "switched on again");
    await tx.exec("reset role"); await tx.query("update company_members set role = 'admin' where user_id = $1", [USERS.a_asha]); await tx.exec("set local role authenticated");
    same(await calls("a_asha"), 14, "made an admin");
    await tx.exec("reset role"); await tx.query("update company_members set role = 'owner' where user_id = $1", [USERS.a_asha]); await tx.exec("set local role authenticated"); await active(false);
    same(await calls("a_asha"), 14, "an admin can't lock the owner out");
  });
  for (const [status, reads] of [["suspended", everyone], ["cancelled", BOSS]]) {
    await db.query("update companies set status = $1 where id = $2", [status, A.company]);
    for (const who of everyone) await (reads.includes(who) ? allowed : refused)(who, "select 1 from sales_agents limit 1");
    for (const who of everyone) for (const [sql, params] of [[`update telephony_clients set notes = 'n' ${by(13)}`], [`select reassign_lead('+918888888811', '${A.agents.Asha}')`], [prefer, ["Asha"]], [note, [A.clients[13], "note"]], ["update teams set name = 'x'"],
      [task, [null, A.agents.Asha]], [`select rename_agent('${A.agents.Asha}', 'Zed') as done`], ["select save_telephony_route_priority_targets($1, $2)", [A.routes[0], target(A.agents.Asha)]], [line, [A.routes[0], A.agents.Asha, "mobile"]]]) await refused(who, sql, params);
  }
  await db.query("update companies set status = 'trial' where id = $1", [A.company]);

  // Servers.
  await run("service_role", async (sql) => {
    const first = (await sql("select create_company($1) as r", [newCompany("twice", "Alpha")]))[0].r;
    const again = (await sql("select create_company($1) as r", [newCompany("twice", "Another name")]))[0].r;
    same(again.company_id, first.company_id, "the same request makes one company");
    same(first.steps.map((s) => `${s.key} ${s.state}`), ["company done", "owner pending", "defaults done", "team pending", "phone pending"], "setup steps");
    same((await sql("select count(*)::int as companies from companies where name in ('Alpha', 'Another name')"))[0].companies, 2, "companies");
    same(await sql("select module, enabled, source from company_modules where company_id = $1 order by 1", [first.company_id]), [["ai_insights", true, "plan"], ["browser_calling", false, "plan"], ["crm", true, "plan"], ["minutes", false, "override"]].map(([module, enabled, source]) => ({ module, enabled, source })), "modules");
    same((await sql("select count(*)::int as n from pipeline_stages where company_id = $1", [first.company_id]))[0].n, 7, "stages");
    ok((await sql("select count(*)::int as n from call_tag_defs where company_id = $1", [first.company_id]))[0].n > 30, "tags");
    await sql("select seed_company($1, 'clinic')", [first.company_id]);
  });
  await as("service_role", async (q) => same((await q("insert into usage_events (company_id, kind, source_key, quantity, unit) values ($1, 'transcription', 'job-1', 12.5, 'minute')", [A.company])).code, "23505", "a repeated usage event is refused, so it can't be billed twice"));
  await run("service_role", async (sql) => {
    const [{ e }] = await sql("select company_entitlements($1) as e", [A.company]);
    ok(new Date(e.access_until) > new Date() && e.period_end === e.access_until, "entitlements say when access ends");
    same({ ...e, access_until: null, period_end: null }, { status: "trial", access_until: null, period_end: null, ai_open: true, modules: ["ai_insights", "crm"], seats: 5, seats_used: 7, minutes_included: 2000, minutes_used: 12.5, minutes_left: 1987.5 }, "entitlements");
  });
  // The console's functions (0007). `person` answers "added", or the field and the message somebody would see.
  await run("service_role", async (sql, tx) => {
    const row = async () => (await sql("select company_rows($1) as r", [A.company]))[0].r;
    const people = async () => (await sql("select company_people($1) as r", [A.company])).map((x) => x.r);
    const before = await row();
    same([before.name, before.plan, before.seats, before.people, before.minutes_used, before.steps_total], ["Alpha", { id: "growth", name: "Growth" }, 5, 7, 12.5, 5], "a client's row");
    same((await sql("select company_rows() as r")).length, 2, "every client");
    same((await people()).map((x) => x.full_name), ["Omar", "Adil", "Off", "Staff", "Mira", "Asha", "Bala", "Gone", "Unverified"], "a client's people, and nobody of B");
    same((await people()).find((x) => x.full_name === "Gone").active, false, "a switched-off agent isn't active");
    const detail = async (id) => (await sql("select company_detail($1) as r", [id]))[0]?.r;
    const page = await detail(A.company);
    same([Object.keys(page).sort(), page.people.length, page.teams.length, page.modules.length, page.phone.numbers, page.phone.extensions, page.audit[0].action], [["audit", "company", "health", "modules", "people", "phone", "steps", "teams"], 9, 3, 4, 3, 1, "company_created"], "the client page");
    ok(!onlyB.some((id) => JSON.stringify(page).includes(id)), "the client page shows something of B");
    ok(!/ciphertext|password/.test(JSON.stringify(page)), "the client page shows a secret");
    same(await detail(uid(999)), null, "no such client");
    await tx.exec("reset role");
    const user = async (n, email) => { await tx.query("insert into auth.users values ($1, $2, now())", [uid(n), email]); return uid(n); };
    const zed = await user(901, "zed@x.test"), yan = await user(902, "yan@x.test"), boss = await user(903, "boss@x.test");
    await tx.exec("set local role service_role");
    const call = async (fn, args) => { await tx.exec("savepoint p"); try { return (await sql(`select ${fn} as r`, args))[0].r; } catch (e) { await tx.exec("rollback to savepoint p"); ok(e.code === "P0001", `${fn}: ${e.message}`); return `${e.hint ?? ""}: ${e.message}`; } };
    const person = async (user_id, extra, company = A.company) => { const r = await call("add_person($1, $2, $3)", [company, user_id, { full_name: "Zed Khan", email: "zed@x.test", mobile: "9000000901", role: "agent", team: "sales", ...extra }]); return r.added === undefined ? r : r.added ? "added" : "already"; };
    const plan = (id, seats) => call("set_company_plan($1, $2, $3)", [A.company, id, seats]);
    same(await person(zed), "seats: All 5 seats are taken. Add seats first.", "no free seat");
    same(await plan("starter", 6), "seats: 7 people have a login, so at least 7 seats.", "fewer seats than people");
    same(await plan("nope", 9), "plan_id: Choose a plan.", "unknown plan");
    await plan("starter", 9);
    same(await sql("select module, enabled from company_modules where company_id = $1 and enabled order by 1", [A.company]), [{ module: "ai_insights", enabled: true }], "a plan switches its modules");
    for (const [extra, answer] of [[{ role: "boss" }, "role: Choose a role."], [{ role: "owner" }, "role: This client already has an owner."], [{ team: "nope" }, 'team: There is no team "nope".'], [{ team: "" }, "team: Choose a team."],
      [{ mobile: "123" }, "mobile: Enter a 10-digit mobile number."], [{ mobile: "+91 9000000001" }, "mobile: Somebody else here already uses this mobile number."], [{ full_name: "Asha" }, "full_name: Somebody is already called Asha. Add an initial or a surname."],
      [{ email: "yan@x.test" }, "email: The login and the email don't match."]]) same(await person(zed, extra), answer, `add a person: ${JSON.stringify(extra)}`);
    same(await person(USERS.b_asha, { email: "b_asha@x.test" }), "email: This email already has a login.", "a login of another company");
    same(await person(USERS.staff, { email: "staff@x.test" }), "email: GrowBro staff can't be added to a client.", "our own staff");
    same([await person(zed), await person(zed)], ["added", "already"], "adding somebody twice adds them once");
    same(await sql("select role, team, full_name, can_write from membership_of($1)", [zed]), [{ role: "agent", team: "sales", full_name: "Zed Khan", can_write: true }], "they can work at once");
    same((await sql("select user_id, company_id, is_staff from login_of(' ZED@x.test')")), [{ user_id: zed, company_id: A.company, is_staff: false }], "whose login it is");
    same(await person(yan, { full_name: "Yan", email: "yan@x.test", mobile: "9000000902", role: "admin", team: "" }), "added", "an admin needs no team");
    same(await person(boss, { email: "boss@x.test" }), "seats: All 9 seats are taken. Add seats first.", "the seats are full again");
    same((await call("replace_owner($1, $2, $3)", [A.company, boss, { full_name: "New Boss", email: "boss@x.test", mobile: "9000000903" }])).replaced, [USERS.a_owner], "a new owner");
    same(await sql("select role from membership_of($1) union all select role from membership_of($2)", [USERS.a_owner, boss]), [{ role: "owner" }], "only the new one gets in");
    same((await call("replace_owner($1, $2, $3)", [A.company, zed, {}])).replaced, [boss], "somebody already in the company");
    same((await people()).filter((x) => x.role === "owner" && x.active).map((x) => [x.full_name, Boolean(x.agent_id)]), [["Zed Khan", true]], "they keep their calls");
    const zedAgent = (await sql("select agent_id from company_members where user_id = $1", [zed]))[0].agent_id;
    const agent = async () => (await sql("select active, device_token_version as v from sales_agents where id = $1", [zedAgent]))[0];
    same(await agent(), { active: true, v: 1 }, "the new owner's phone goes on");
    // Switching somebody back on takes a seat, unless they already have one.
    const switched = async (id, on) => { await tx.exec("savepoint s"); try { await sql("update sales_agents set active = $2 where id = $1", [id, on]); return "ok"; } catch (e) { await tx.exec("rollback to savepoint s"); return `${e.hint}: ${e.message}`; } };
    const gone = (await sql("select agent_id from company_members m join sales_agents a on a.id = m.agent_id where m.company_id = $1 and a.full_name = 'Gone'", [A.company]))[0].agent_id;
    await sql("update company_members set active = false where agent_id = $1", [gone]);
    await sql("update subscriptions set seats = (select count(*) from company_members where company_id = $1 and active) where company_id = $1", [A.company]);
    ok(/^seats: All \d+ seats are taken/.test(await switched(gone, true)), "somebody is switched on without a free seat");
    await sql("update subscriptions set seats = seats + 1 where company_id = $1", [A.company]);
    same(await switched(gone, true), "ok", "with a free seat they are switched on");
    // A manager who is moved leads the new team at once, and no longer the old one.
    await sql("with a as (insert into sales_agents (company_id, full_name, mobile, team) values ($1, 'Mira', '9000000944', 'sales') returning id) update company_members set agent_id = a.id from a where user_id = $2", [A.company, USERS.a_manager]);
    await sql("update sales_agents set team = 'hr' where full_name = 'Mira' and company_id = $1", [A.company]);
    same((await sql("select team from membership_of($1)", [USERS.a_manager]))[0].team, "hr", "a manager's new team");
    await tx.exec("savepoint again");
    await call("replace_owner($1, $2, $3)", [A.company, boss, {}]);
    same(await agent(), { active: false, v: 2 }, "a replaced owner's phone is signed out");
    await tx.exec("rollback to savepoint again");
    same(await sql("select count(*)::int as n from company_members where company_id = $1 and role = 'owner' and active", [B.company]), [{ n: 1 }], "B keeps its owner");
    // The checklist follows the facts.
    const steps = async () => Object.fromEntries((await sql("select company_steps($1) as r", [A.company]))[0].r.map((x) => [x.key, x.state]));
    same([(await steps()).owner, (await steps()).phone], ["pending", "skipped"], "no browser calling, so no phone to set up");
    await sql("update provisioning_steps set state = 'waiting' where key = 'owner' and company_id = $1", [A.company]);
    same((await steps()).owner, "waiting", "the owner has a link");
    await tx.exec("reset role"); await tx.query("update auth.users set last_sign_in_at = now() where id = $1", [zed]); await tx.exec("set local role service_role");
    same((await steps()).owner, "done", "the owner has signed in");
    await sql("update subscriptions set razorpay_subscription_id = 'sub_1' where company_id = $1", [A.company]);
    same(await plan("scale", 20), ": This client pays by subscription. Change it under Billing.", "a paying client");
    await sql("update companies set status = 'cancelled' where id = $1", [A.company]);
    same(await person(yan), ": This client is closed.", "a closed client");
  });
  for (const sql of ["update audit_log set action = 'x'", "delete from audit_log", "truncate audit_log"]) await refused("service_role", sql);
  // A call is saved even when its customer's row can't be, and never makes a colleague a lead.
  await run("service_role", async (sql) => {
    await sql("insert into telephony_cdr_records (company_id, record_key, direction, caller_number, agent_name) values ($1, 'new', 'inbound', '+91 5555555555', 'Bala')", [A.company]);
    same(await sql("select right(phone_key, 4) as k, stage_key from telephony_clients where phone_key = '5555555555'"), [{ k: "5555", stage_key: "new" }], "a new customer becomes a lead");
  });
  await db.exec("begin; alter table telephony_clients add constraint broken check (phone_key <> '6666666666') not valid");
  await db.query("insert into telephony_cdr_records (company_id, record_key, direction, caller_number, agent_name) values ($1, 'new', 'inbound', '+916666666666', 'Bala')", [A.company]);
  same((await rowsOf("select agent_id from telephony_cdr_records where record_key = 'new'")), [{ agent_id: A.agents.Bala }], "the call is saved anyway");
  await db.exec("rollback");

  // AI work takes turns. A has 500 calls waiting and B three.
  await db.exec("begin");
  const waiting = "insert into call_recordings (company_id, filename, storage_path, upload_status, size_bytes, disposition, created_at) select $1::uuid, 'w' || n, $1 || '/w' || n, 'uploaded', 999, 'ANSWERED', now() - interval '1 hour' from generate_series(1, $2::int) n";
  await db.query(waiting, [A.company, 500]); await db.query(waiting, [B.company, 3]);
  const round = async (limit, each) => (await rowsOf("select company_id as c, recording_id as r from next_ai_jobs($1, $2)", [limit, each]));
  const split = (jobs) => [A, B].map((c) => jobs.filter((j) => j.c === c.company).length);
  const firstRound = await round(4, 5);
  same(split(firstRound), [2, 2], "the first round serves both companies equally");
  const work = (ids, status) => db.query("update telephony_call_analyses set analysis_status = $2, locked_at = now(), metric_evaluations = '[]' where recording_id = any ($1)", [ids, status]);
  await work(firstRound.map((j) => j.r), "processing");
  same(split(await round(10, 2)), [0, 0], "what is running counts");
  same(split(await round(10, 3)), [1, 1], "one more each");
  await db.query("update companies set status = 'suspended' where id = $1", [A.company]);
  same(split(await round(10, 9)), [0, 1], "a suspended company is skipped");
  await db.query("update companies set status = 'trial', access_until = now() - interval '1 day' where id = $1", [A.company]);
  same(split(await round(10, 9)), [0, 1], "an ended trial is skipped");
  await db.query("update companies set access_until = now() + interval '1 day' where id = $1", [A.company]);
  await db.query("update telephony_call_analyses set locked_at = now() - interval '16 minutes' where analysis_status = 'processing'");
  same(split(await round(10, 3)), [3, 3], "stuck work is released");
  await db.query("update telephony_call_analyses set analysis_status = 'failed', consecutive_failures = 1, next_attempt_at = now() + interval '5 minutes' where company_id = $1 and analysis_status = 'pending'", [B.company]);
  same(split(await round(10, 3)), [3, 0], "a failed call waits for its next try");
  await db.query("update telephony_call_analyses set next_attempt_at = now() - interval '1 second' where company_id = $1 and analysis_status = 'failed'", [B.company]);
  same(split(await round(10, 3)), [3, 3], "and is then tried again");
  await db.query("update telephony_call_analyses set analysis_status = 'failed', consecutive_failures = 3 where company_id = $1 and analysis_status in ('pending', 'failed')", [B.company]);
  same(split(await round(10, 3)), [3, 0], "three failures and a call is left alone");
  await db.exec("rollback");

  // Deleting a company takes everything of it and nothing else; its log stays.
  await db.exec("begin");
  await db.query("delete from companies where id = $1", [A.company]);
  for (const t of tables.filter((x) => x.key)) same((await rowsOf(`select count(*)::int as n from ${t.name} where ${t.key} = $1`, [A.company]))[0].n, 0, `${t.name} after deleting a company`);
  same((await rowsOf(everything))[0].h, untouched, "company B after deleting company A");
  await db.exec("rollback");
  await db.close();
  return checks;
}

// ---- Faults: [what goes wrong, file, text, what it becomes]. An empty text adds the last part at the end of the file. ----
const [PEOPLE, CALLS_SQL, CRM, MONEY, ACCESS, FUNCTIONS, CONSOLE] = FILES;
const FAULTS = [
  ["no company check in any rule", ACCESS, "format('%s = (select public.%s()) and (%s)'", "format('(%s is not null and (select public.%s()) is not null) and (%s)'"],
  ["one table readable by every login", ACCESS, "", "create policy oops on public.tasks for select to authenticated using ((select public.my_company()) is not null);"],
  ["one write rule without a company check", ACCESS, "", "create policy oops on public.teams for update to authenticated using ((select public.my_open_company()) is not null);"],
  ["a rule that lets every login in", ACCESS, "", "create policy oops on public.sales_agents for select to authenticated using (true);"],
  ["a table open to the public key", ACCESS, "", "grant select on public.sales_agents to anon;"],
  ["a switched-off login still works", PEOPLE, "and m.active and", "and"],
  ["an unconfirmed email still works", PEOPLE, "and u.email_confirmed_at is not null\n    and (m.role", "and (m.role"],
  ["our own staff read tables", PEOPLE, "p.user_id = m.user_id and p.active)", "false)"],
  ["a function forgets the company when reading", FUNCTIONS, "where c.company_id = (select public.my_company()) and c.assigned_agent_id is not null", "where c.assigned_agent_id is not null"],
  ["a function forgets the company when writing", FUNCTIONS, "update public.sales_agents set full_name = v_name where company_id = v_company and id = p_agent_id;", "update public.sales_agents set full_name = v_name where id = p_agent_id;"],
  ["new functions open to everyone", PEOPLE, "alter default privileges revoke execute on functions from public;", ""],
  ["a view that ignores the reader's rules", CALLS_SQL, " with (security_invoker = true)", ""],
  ["a link between tables without the company", CRM, "foreign key (company_id, client_id) references public.telephony_clients (company_id, id) on delete cascade,\n  foreign key (company_id, agent_id)", "foreign key (client_id) references public.telephony_clients (id) on delete cascade,\n  foreign key (company_id, agent_id)"],
  ["a new table without row security", FUNCTIONS, "", "create table public.later (company_id uuid not null, note text);"],
  ["every recording file readable", ACCESS, "and split_part(name, '/', 1) = (select public.my_company())::text\n  and exists (select 1 from public.call_recordings r where r.storage_path = objects.name)", ""],
  ["an agent can take a lead", CRM, "and public.my_role() = 'agent' then\n    raise", "and false then\n    raise"],
  ["a colleague's number opens their calls", ACCESS, "'agent'\n    and k not in (select n.phone_key", "'agent'\n    or k not in (select n.phone_key"],
  ["a number is forgotten when it changes", PEOPLE, "create trigger note_own_number after insert or update of mobile on public.sales_agents", "create trigger note_own_number after update of mobile on public.sales_agents"],
  ["the company's own lines count as customers", CALLS_SQL, "create trigger note_own_number after insert or update of did_e164, website_number on public.telephony_routes for each row execute function public.note_own_number();", ""],
  ["deleted rows are announced to every login", ACCESS, "alter publication supabase_realtime set (publish = 'insert, update');", ""],
  ["AI keeps working after the trial", FUNCTIONS, "c.access_until is null or c.access_until > now() or", "true or"],
  ["a suspended company can write", ACCESS, "'my_company' else 'my_open_company'", "'my_company' else 'my_company'"],
  ["a seat can be oversold", CONSOLE, "m.active) >= v_seats", "m.active) > v_seats + 5"],
  ["another company's login can be taken over", CONSOLE, "    raise exception 'This email already has a login.' using hint = 'email';\n", "    delete from public.company_members where user_id = p_user;\n"],
  ["the old owner's phone keeps working", CONSOLE, "set active = false, device_token_version = a.device_token_version + 1", "set active = a.active"],
  ["a moved manager keeps the old team", PEOPLE, "coalesce(a.team, m.team),", "coalesce(m.team, a.team),"],
  ["switching a person on ignores the seats", CALLS_SQL, "where m.company_id = new.company_id and m.active) >= v_seats", "where false) >= v_seats"],
  ["the old owner keeps their access", CONSOLE, "update public.company_members set active = false where company_id = p_company and user_id = any (v_old);", ""],
  ["the people of every company listed", CONSOLE, "where m.company_id = p_company\n  order by", "where true\n  order by"],
  ["the same usage billed twice", MONEY, "unique (company_id, kind, source_key)", "unique (id, company_id, kind, source_key)"],
  ["one company takes every AI turn", FUNCTIONS, "order by turn, random()", "order by (select c.name from public.companies c where c.id = company_id), turn"],
];

async function speed() {
  const db = await build();
  const A = await fixture(db, "a", "Alpha");
  console.log("adding 20,000 calls, each with a recording and an analysis...");
  const t0 = performance.now();
  // 40 agents, 6,000 customers; Asha has 1 call in 10. 1 customer in 3 has an owner.
  await db.query("insert into sales_agents (company_id, full_name, mobile, email, team) select $1, 'Agent ' || n, '91000000' || n, 'agent' || n || '@x.test', 'sales' from generate_series(10, 49) n", [A.company]);
  await db.query(`insert into telephony_cdr_records (company_id, record_key, linked_id, direction, caller_number, destination, agent_name, started_at, billable_seconds, disposition)
    select $1, 's' || n, 's' || n, 'inbound', '+9177' || lpad((n * 7919 % 6000)::text, 8, '0'), '0801234', case when n % 10 = 0 then 'Asha' else 'Agent ' || (10 + n % 40) end, now() - n * interval '4 minutes', 60, 'ANSWERED' from generate_series(1, 20000) n`, [A.company]);
  await db.query(`insert into call_recordings (company_id, linked_id, filename, storage_path, caller_number, called_did, agent_name, started_at, created_at, upload_status, size_bytes, disposition)
    select company_id, record_key, record_key, company_id || '/' || record_key, caller_number, destination, agent_name, started_at, started_at, 'uploaded', 9999, 'ANSWERED' from telephony_cdr_records where record_key like 's%'`);
  await db.query("insert into telephony_call_analyses (company_id, recording_id, transcript, analysis_status, transcript_status, metric_evaluations, created_at) select company_id, id, repeat('word ', 200), 'completed', 'completed', '[]', created_at from call_recordings where linked_id like 's%'");
  await db.query("insert into call_tags (company_id, recording_id, dimension, tag_key, source) select r.company_id, r.id, x.d, x.k, 'ai' from call_recordings r, (values ('call_type', 'follow_up'), ('objection', 'none'), ('next_step', 'callback')) x(d, k) where r.linked_id like 's%'");
  await db.query("update telephony_clients set assigned_agent_id = (select id from sales_agents where full_name = 'Agent ' || (10 + right(phone_key, 3)::int % 40)) where phone_key like '77%' and right(phone_key, 3)::int % 3 = 0");
  await db.exec("analyze");
  console.log(`  ${Math.round(performance.now() - t0)} ms (all triggers included)`);
  const day = "started_at >= now() - interval '1 day' and started_at < now()";
  const QUERIES = {
    "call log, newest day": `select * from telephony_cdr_records where ${day} order by started_at desc limit 1000`,
    "newest 500 recordings": "select * from call_recordings order by started_at desc nulls last, created_at desc limit 500",
    "newest 500 analyses": "select recording_id, lead_temperature, created_at from telephony_call_analyses where analysis_status = 'completed' order by created_at desc limit 500",
    "analyses of one day": `select * from telephony_call_analyses where recording_id in (select id from call_recordings where ${day})`,
    "one customer's calls": "select * from telephony_cdr_records where (direction = 'outbound' and destination like '%7700000119') or (direction = 'inbound' and caller_number like '%7700000119') or (direction is null and caller_number like '%7700000119') order by started_at desc limit 300",
    "leads, newest 1000": "select * from telephony_clients order by updated_at desc limit 1000",
    "call tags, first page": "select recording_id, dimension, tag_key, source, note from call_tags order by recording_id, dimension, tag_key, source limit 1000",
    "call tags, last page": "select recording_id, dimension, tag_key, source, note from call_tags order by recording_id, dimension, tag_key, source limit 1000 offset 49000",
    "lead owners": "select * from lead_assignments()",
    "one file": `select name from storage.objects where name = '${A.company}/a11.m4a'`,
    "one changed call (live update)": "select * from call_change_feed where record_key = 's20'",
    "one changed analysis (live update)": `select * from telephony_call_analyses where recording_id = '${A.recordings.a11}'`,
    "count all my calls": "select count(*) from telephony_cdr_records",
  };
  let slowest = 0;
  console.log(`${"".padEnd(38)}${["a_owner", "a_manager", "a_asha"].map((w) => w.slice(2).padStart(10)).join("")}   ms, median of 5`);
  for (const [name, sql] of Object.entries(QUERIES)) {
    const cells = [];
    for (const who of ["a_owner", "a_manager", "a_asha"]) await db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USERS[who] })]);
      await tx.exec("set local role authenticated");
      const times = [];
      for (let i = 0; i < 5; i += 1) { const t = performance.now(); await tx.query(sql); times.push(performance.now() - t); }
      times.sort((x, y) => x - y); cells.push(times[2]); slowest = Math.max(slowest, times[2]);
      await tx.rollback();
    });
    console.log(`${name.padEnd(38)}${cells.map((c) => c.toFixed(1).padStart(10)).join("")}`);
  }
  await db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: USERS.a_admin })]);
    await tx.exec("set local role authenticated");
    const t = performance.now(); await tx.query("select rename_agent($1, 'Asha Rao')", [A.agents.Asha]);
    console.log(`${"rename a person with 2,000 calls".padEnd(38)}${(performance.now() - t).toFixed(1).padStart(10)}`);
    await tx.rollback();
  });
  const t = performance.now(); await db.query("select * from next_ai_jobs(10, 5)");
  console.log(`${"next_ai_jobs (server)".padEnd(38)}${(performance.now() - t).toFixed(1).padStart(10)}`);
  await db.close();
  assert.ok(slowest < 500, `slowest query took ${Math.round(slowest)} ms; the limit is 500`);
}

const started = performance.now();
const seconds = () => `${((performance.now() - started) / 1000).toFixed(1)} s`;
if (process.argv.includes("--speed")) await speed();
else if (process.argv.includes("--faults")) {
  let missed = 0;
  // "--part 2/4" runs every fourth fault, starting at the second: start the parts side by side to finish sooner.
  const [part, parts] = (process.argv[process.argv.indexOf("--part") + 1 || Infinity] ?? "1/1").split("/").map(Number);
  const mine = FAULTS.filter((_, i) => i % parts === part - 1);
  assert.ok(mine.length, "no such part");
  for (const [what, file, from, to] of mine) {
    const text = SOURCES[file];
    if (from) assert.equal(text.split(from).length, 2, `fault "${what}": its text must be in ${file} exactly once`);
    const caught = await runTest({ ...SOURCES, [file]: from ? text.replace(from, () => to) : `${text}\n${to}` }, { quick: true }).then(() => null, (e) => e);
    // Only a failed check counts. A database that no longer builds would prove nothing.
    const good = caught instanceof assert.AssertionError;
    if (!good) missed += 1;
    console.log(`${good ? "caught" : "MISSED"}  ${what}${caught ? `\n          ${caught.message.split("\n")[0].slice(0, 170)}` : ""}`);
  }
  console.log(`${mine.length - missed} of ${mine.length} faults caught (all: ${FAULTS.length}), ${seconds()}`);
  process.exitCode = missed ? 1 : 0;
} else console.log(`two companies: ${await runTest(SOURCES)} checks passed, ${seconds()}`);
