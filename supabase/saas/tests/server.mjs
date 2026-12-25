// A stand-in for a Supabase project: the real database rules (database.mjs) behind just enough of its REST, sign-in and
// file addresses to run our real API and web code against. Anything it doesn't know is an error, never a guess: an unknown
// column fails here as it would there.
import { randomBytes, randomUUID } from "node:crypto";
import { database } from "./database.mjs";

export const SITE = "https://db.test";
export const SERVICE = "service-key";
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const reply = (body, status = 200) => new Response(body === undefined || status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
class Refused extends Error { constructor(status, body) { super(body.message ?? body.msg); this.status = status; this.body = body; } }

/** "a,b.eq.x,and(c,d)" -> its parts at the outer level. */
function parts(text) {
  const out = [""]; let depth = 0, quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "(") depth += 1;
    if (!quoted && char === ")") depth -= 1;
    if (char === "," && !depth && !quoted) out.push(""); else out[out.length - 1] += char;
  }
  return out.filter(Boolean);
}
const bare = (value) => (/^".*"$/s.test(value) ? value.slice(1, -1).replaceAll('\\"', '"') : value);

export async function server() {
  const db = await database();
  const rows = async (sql) => (await db.query(sql)).rows;
  const tables = {}, functions = {};
  for (const c of await rows("select table_name t, column_name c, is_generated = 'ALWAYS' g from information_schema.columns where table_schema = 'public'")) (tables[c.t] ??= {})[c.c] = c;
  for (const f of await rows(`select p.proname n, p.proargnames[1:p.pronargs] a, array(select format_type(t, null) from unnest(p.proargtypes) t) k, p.proretset many,
      t.typtype = 'c' or p.prorettype = 'record'::regtype wide, p.prorettype = 'void'::regtype nothing from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace`)) functions[f.n] = f;
  const links = await rows(`select conrelid::regclass::text f, confrelid::regclass::text t, array(select attname::text from pg_attribute a, unnest(conkey) with ordinality k(n, i) where a.attrelid = conrelid and a.attnum = k.n order by i) fc,
      array(select attname::text from pg_attribute a, unnest(confkey) with ordinality k(n, i) where a.attrelid = confrelid and a.attnum = k.n order by i) tc from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`);
  const files = new Map(), passwords = new Map(), links_ = new Map();
  const refused = []; // every request answered with an error: { who, path, code }

  const column = (table, text) => {
    const [name, ...path] = text.split(/(->>?)/);
    if (!tables[table][name]) throw new Refused(400, { code: "42703", message: `column ${table}.${name} does not exist` });
    return `${table}.${name}${path.map((p, i) => (i % 2 ? quote(p) : p)).join("")}`;
  };
  const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  function test(table, text) { // column.op.value
    const group = /^(not\.)?(and|or)\((.*)\)$/s.exec(text);
    if (group) return `${group[1] ? "not " : ""}(${parts(group[3]).map((p) => test(table, p)).join(` ${group[2]} `)})`;
    const [, name, not, op, value] = /^([^.]+(?:->>?[^.]+)?)\.(not\.)?([a-z]+)\.(.*)$/s.exec(text) ?? [];
    if (!name) throw new Error(`server.mjs: can't read the filter "${text}"`);
    const left = column(table, name), right = bare(value);
    const sql = OPS[op] ? `${left} ${OPS[op]} ${quote(right)}` : op === "like" || op === "ilike" ? `${left} ${op} ${quote(right.replaceAll("*", "%"))}`
      : op === "is" && /^(null|true|false)$/.test(right) ? `${left} is ${right}` : op === "in" ? `${left} in (${parts(value.slice(1, -1)).map((v) => quote(bare(v))).join(", ") || "null"})` : null;
    if (!sql) throw new Error(`server.mjs: add "${op}"`);
    return `${not ? "not " : ""}(${sql})`;
  }
  function fields(table, select) {
    return parts(select || "*").map((item) => {
      const [, alias, name, inner] = /^(?:([a-z_]+):)?([^(]+)(?:\((.*)\))?$/s.exec(item);
      if (inner === undefined) return name === "*" ? `${table}.*` : `${column(table, name)} as ${alias ?? name.split(/->>?/).pop()}`;
      const link = links.find((l) => (l.f === table && l.t === name) || (l.t === table && l.f === name));
      if (!link) throw new Refused(400, { code: "PGRST200", message: `no link between ${table} and ${name}` });
      const one = link.f === table, on = link.fc.map((c, i) => `${link.f}.${c} = ${link.t}.${link.tc[i]}`).join(" and ");
      return `(select ${one ? "to_jsonb(x)" : "coalesce(jsonb_agg(x), '[]')"} from (select ${fields(name, inner)} from ${name} where ${on}) x) as ${alias ?? name}`;
    }).join(", ");
  }

  function statement(method, table, query, body, prefer) {
    if (!tables[table]) throw new Refused(404, { code: "PGRST205", message: `Could not find the table 'public.${table}'` });
    const where = [], tail = {};
    let select = "*", conflict = null;
    for (const [key, value] of query) {
      if (key === "select") select = value;
      else if (key === "on_conflict") conflict = value;
      else if (["order", "limit", "offset", "columns"].includes(key)) tail[key] = value;
      else where.push(key === "or" || key === "and" ? test(table, `${key}${value}`) : test(table, `${key}.${value}`));
    }
    const filter = where.length ? ` where ${where.join(" and ")}` : "";
    const wants = /return=representation/.test(prefer);
    const back = wants ? ` returning ${fields(table, select)}` : "";
    if (method === "GET") {
      const order = tail.order?.split(",").map((o) => { const [name, ...how] = o.split("."); return `${column(table, name)}${how.map((h) => ({ asc: " asc", desc: " desc", nullslast: " nulls last", nullsfirst: " nulls first" })[h]).join("")}`; }).join(", ");
      return `select ${fields(table, select)} from ${table}${filter}${order ? ` order by ${order}` : ""}${tail.limit ? ` limit ${Number(tail.limit)}` : ""}${tail.offset ? ` offset ${Number(tail.offset)}` : ""}`;
    }
    if (method === "DELETE") return `delete from ${table}${filter}${back}`;
    const list = Array.isArray(body) ? body : [body], keys = [...new Set(list.flatMap(Object.keys))];
    const wrong = keys.find((k) => !tables[table][k]);
    if (wrong) throw new Refused(400, { code: "PGRST204", message: `Could not find the '${wrong}' column of '${table}'` });
    if (method === "PATCH") return `update ${table} set ${keys.map((k) => `${k} = new_values.${k}`).join(", ")} from jsonb_populate_record(null::${table}, ${quote(JSON.stringify(body))}::jsonb) new_values${filter}${back}`;
    const merge = /merge-duplicates/.test(prefer), ignore = /ignore-duplicates/.test(prefer);
    const change = conflict && merge ? ` on conflict (${conflict}) do update set ${keys.map((k) => `${k} = excluded.${k}`).join(", ")}` : ignore ? ` on conflict${conflict ? ` (${conflict})` : ""} do nothing` : "";
    return `insert into ${table} (${keys.join(", ")}) select ${keys.join(", ")} from jsonb_populate_recordset(null::${table}, ${quote(JSON.stringify(list))}::jsonb)${change}${back}`;
  }
  function call(name, args) {
    const f = functions[name], given = Object.keys(args);
    if (!f || given.some((a) => !(f.a ?? []).includes(a))) throw new Refused(404, { code: "PGRST202", message: `Could not find the function public.${name}(${given.join(", ")})` });
    const values = given.map((a) => { const type = f.k[f.a.indexOf(a)], v = args[a]; return `${a} => ${v === null ? "null" : type === "jsonb" ? quote(JSON.stringify(v)) : quote(v)}::${type}`; }).join(", ");
    return { sql: f.wide ? `select * from ${name}(${values})` : `select ${name}(${values}) as value`, read: (found) => (f.nothing ? undefined : f.wide ? found : f.many ? found.map((r) => r.value) : found[0]?.value ?? null) };
  }

  // Ours start with "x." (session() below). Anything else, such as a phone's device token, is not a login.
  const claimsOf = (token) => { try { return token.startsWith("x.") ? JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) : null; } catch { return null; } };
  async function run(token, sql) {
    const claims = token === SERVICE ? { role: "service_role" } : claimsOf(token);
    if (!claims) throw new Refused(401, { message: "JWT invalid" });
    return db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await tx.exec(`set local role ${claims.role ?? "authenticated"}`);
      return (await tx.query(sql)).rows;
    }).catch((e) => { if (!e.code) throw e; throw new Refused(e.code === "42501" ? 403 : e.code === "23505" ? 409 : 400, { code: e.code, message: e.message, hint: e.hint ?? null, details: e.detail ?? null }); });
  }

  // ---- Sign-in -------------------------------------------------------------------------------------------------------
  const user = async (where) => (await rows(`select * from auth.users where ${where}`))[0];
  const session = (u, aal = "aal1") => ({ access_token: ["x", Buffer.from(JSON.stringify({ sub: u.id, email: u.email, role: "authenticated", aal, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"), "x"].join("."), refresh_token: randomUUID(), expires_in: 3600, token_type: "bearer", user: { id: u.id, email: u.email } });
  async function auth(method, path, token, body) {
    const admin = () => { if (token !== SERVICE) throw new Refused(403, { msg: "not admin" }); };
    if (path === "user") {
      const u = claimsOf(token) && await user(`id = ${quote(claimsOf(token).sub)}`);
      if (!u) throw new Refused(401, { msg: "invalid JWT" });
      if (method === "PUT") { if ((body.password ?? "").length < 8) throw new Refused(422, { msg: "Password should be at least 8 characters." }); passwords.set(u.id, body.password); }
      return { id: u.id, email: u.email };
    }
    if (path === "admin/users" && method === "POST") {
      admin();
      if (await user(`lower(email) = lower(${quote(body.email)})`)) throw new Refused(422, { error_code: "email_exists", msg: "A user with this email address has already been registered" });
      const id = randomUUID();
      await db.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)", [id, body.email.toLowerCase(), body.email_confirm ? new Date() : null]);
      return { id, email: body.email.toLowerCase() };
    }
    if (path.startsWith("admin/users/") && method === "DELETE") { admin(); await db.query("delete from auth.users where id = $1", [path.split("/")[2]]); return {}; }
    if (path === "admin/generate_link") {
      admin();
      const u = await user(`email = ${quote(body.email.toLowerCase())}`);
      if (!u) throw new Refused(404, { msg: "User not found" });
      const hashed_token = randomBytes(20).toString("hex"); links_.set(hashed_token, u.id);
      return { ...u, hashed_token, action_link: `${SITE}/auth/v1/verify?token=${hashed_token}`, verification_type: body.type };
    }
    if (path === "verify") {
      const id = links_.get(body.token_hash); links_.delete(body.token_hash);
      if (!id || body.type !== "recovery") throw new Refused(403, { error_code: "otp_expired", msg: "Email link is invalid or has expired" });
      await db.query("update auth.users set last_sign_in_at = now(), email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1", [id]);
      return session(await user(`id = ${quote(id)}`));
    }
    if (path === "token") {
      const u = body.email && await user(`email = ${quote(body.email.toLowerCase())}`);
      if (!u || passwords.get(u.id) !== body.password) throw new Refused(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return session(u);
    }
    if (path === "logout") return undefined;
    throw new Error(`server.mjs: add auth/${path}`);
  }

  // ---- Files ---------------------------------------------------------------------------------------------------------
  async function storage(method, path, token, init) {
    const [, signing, name] = /^object\/(upload\/sign\/|sign\/)?(.+)$/.exec(path) ?? [];
    if (!name) throw new Error(`server.mjs: add storage/${path}`);
    const [bucket, ...rest] = name.split("/").map(decodeURIComponent), file = rest.join("/");
    if (method === "POST" && signing === "sign/" && !file) { // several at once: each one answers for itself
      const found = await run(token, `select name from storage.objects where bucket_id = ${quote(bucket)}`), { paths } = JSON.parse(String(init.body));
      return reply(paths.map((path) => (found.some((f) => f.name === path) ? { path, signedURL: `/object/sign/${bucket}/${path}?token=t`, error: null } : { path, signedURL: null, error: "Either the object does not exist or you do not have access to it" })));
    }
    if (method === "PUT" && signing === "upload/sign/") {
      files.set(`${bucket}/${file}`, new Uint8Array(await new Response(init.body).arrayBuffer()));
      await db.query("insert into storage.objects (bucket_id, name) values ($1, $2)", [bucket, file]);
      return reply({ Key: name });
    }
    if (signing === "upload/sign/") { if (token !== SERVICE) throw new Refused(403, { message: "refused" }); return reply({ url: `/object/upload/sign/${name}?token=t` }); }
    const visible = await run(token, `select 1 from storage.objects where bucket_id = ${quote(bucket)} and name = ${quote(file)}`);
    if (!visible.length || !files.has(`${bucket}/${file}`)) throw new Refused(404, { message: "Object not found" });
    return signing ? reply({ signedURL: `/object/sign/${name}?token=t` }) : new Response(files.get(`${bucket}/${file}`), { headers: { "content-type": "audio/wav" } });
  }

  /** Use as fetch(). `others` answers every address that isn't this project's. */
  const fetchFrom = (others) => async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== SITE) return others(url, init);
    const headers = new Headers(init.headers), method = (init.method ?? "GET").toUpperCase(), token = (headers.get("authorization") ?? "").replace(/^Bearer /, "") || headers.get("apikey");
    const path = url.pathname.replace(/^\/(rest|auth|storage)\/v1\//, ""), area = url.pathname.split("/")[1];
    try {
      if (area === "storage") return await storage(method, path, token, init);
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      if (area === "auth") return reply(await auth(method, path, token, body));
      if (path.startsWith("rpc/")) { const { sql, read } = call(path.slice(4), body ?? {}); const value = read(await run(token, sql)); return reply(value, value === undefined ? 204 : 200); }
      const prefer = headers.get("prefer") ?? "", found = await run(token, statement(method, path, url.searchParams, body, prefer));
      return method === "GET" || /return=representation/.test(prefer) ? reply(found) : reply(undefined, method === "POST" ? 201 : 204);
    } catch (e) {
      if (e instanceof Refused) { refused.push({ who: token === SERVICE ? "server" : "app", path: `${path}${url.search}`, code: e.body.code ?? "" }); return reply(e.body, e.status); }
      throw e;
    }
  };
  /** A login that already exists, as it would after signing in. */
  const signedIn = async (email, aal) => session(await user(`email = ${quote(email)}`), aal);
  return { db, rows, files, refused, fetchFrom, signedIn };
}
