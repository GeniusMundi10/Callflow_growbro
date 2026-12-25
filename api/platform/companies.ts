import type { NewCompany } from "../../src/contracts/platform.js";
import { HttpError, systemDb } from "../_lib/db.js";
import { requirePlatform } from "../_lib/member.js";
import { checkEmailFree, contactOf } from "../_lib/people.js";
import { bodyOf, route } from "../_lib/route.js";
import { createdWith, MODULES, setUpOwner, textOf, wholeOf } from "./_lib/console.js";

/** Run a check and name the field as the New client screen does. */
function under<T>(prefix: string, check: () => T): T {
  try { return check(); } catch (error) {
    if (error instanceof HttpError && error.field) error.field = `${prefix}.${error.field}`;
    throw error;
  }
}

/** Only what we checked goes on: create_company() keeps the whole object in the record. */
function newCompany(body: Record<string, unknown>): NewCompany {
  const request_key = textOf(body.request_key, 8, 100, "The request wasn't understood.", "request_key");
  const name = textOf(body.name, 2, 120, "Enter the company's name.", "name");
  const industry = textOf(body.industry || "general_sales", 1, 60, "Choose an industry.", "industry");
  const gstin = body.gstin ? textOf(body.gstin, 15, 15, "A GSTIN has 15 characters.", "gstin").toUpperCase() : null;
  if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) throw new HttpError(400, "A GSTIN looks like 07AAAAA0000A1Z5.", "gstin");
  const timezone = textOf(body.timezone || "Asia/Kolkata", 1, 60, "Choose a time zone.", "timezone");
  // A time zone the browser can't read would break every date on the client's screens.
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw new HttpError(400, "Choose a time zone.", "timezone"); }
  const owner = under("owner", () => contactOf(body.owner));
  const plan_id = textOf(body.plan_id, 1, 30, "Choose a plan.", "plan_id");
  const seats = wholeOf(body.seats, 1, 1000, "Enter 1 to 1,000 seats.", "seats");
  const trial_days = wholeOf(body.trial_days, 0, 90, "Enter 0 to 90 days.", "trial_days");
  const modules = body.modules;
  if (!Array.isArray(modules) || modules.some((m) => !MODULES.includes(m))) throw new HttpError(400, "Choose from the listed modules.", "modules");
  return { request_key, name, industry, gstin, timezone, owner, plan_id, seats, trial_days, modules: MODULES.filter((m) => modules.includes(m)) as NewCompany["modules"] };
}

export default route({
  GET: async (req) => {
    await requirePlatform(req);
    return { companies: await systemDb.rpc<unknown[]>("company_rows") };
  },

  POST: async (req, res) => {
    const staff = await requirePlatform(req);
    const wanted = newCompany(bodyOf(req));
    const byKey = `companies?request_key=eq.${encodeURIComponent(wanted.request_key)}&select=id`;
    let id = (await systemDb.query<{ id: string }[]>(byKey))[0]?.id;
    if (!id) {
      // Everything that can be refused is refused before the company exists.
      try { await checkEmailFree(wanted.owner.email); } catch (error) {
        if (error instanceof HttpError && error.field === "email") error.field = "owner.email";
        throw error;
      }
      const plans = await systemDb.query(`plans?id=eq.${encodeURIComponent(wanted.plan_id)}&active=eq.true&select=id`);
      if (!plans.length) throw new HttpError(400, "Choose a plan.", "plan_id");
      id = (await systemDb.rpc<{ company_id: string }>("create_company", { p: { ...wanted, created_by: staff.userId } })).company_id;
    }
    // Also after creating: two different requests with one key at the same moment both get the first company.
    const first = await createdWith(id);
    if (!first || first.name !== wanted.name || first.owner.email !== wanted.owner.email) throw new HttpError(409, "This request was already used for another client. Start a new one.");
    const owner_link = await setUpOwner(id, first.owner, req);
    const steps = await systemDb.rpc<unknown[]>("company_steps", { p_company: id });
    res.statusCode = 201;
    return { company_id: id, steps, owner_link };
  },
});
