import type { Plan } from "../../src/contracts/platform.js";
import { HttpError, systemDb } from "../_lib/db.js";
import { audit, requirePlatform } from "../_lib/member.js";
import { bodyOf, route } from "../_lib/route.js";
import { MODULES, textOf, wholeOf } from "./_lib/console.js";

const list = () => systemDb.query<Plan[]>("plans?select=id,name,price_paise,included_minutes,overage_paise,modules,active,sort&order=sort.asc,id.asc");

function planOf(body: Record<string, unknown>): Plan {
  const id = typeof body.id === "string" ? body.id : "";
  if (!/^[a-z0-9_]{2,30}$/.test(id)) throw new HttpError(400, "The plan's id is 2 to 30 small letters, digits or _.", "id");
  const { modules, active } = body;
  if (!Array.isArray(modules) || modules.some((m) => !MODULES.includes(m))) throw new HttpError(400, "Choose from the listed modules.", "modules");
  if (typeof active !== "boolean") throw new HttpError(400, "Say whether the plan is on sale.", "active");
  return {
    id, active,
    name: textOf(body.name, 2, 60, "Enter a name of 2 to 60 characters.", "name"),
    price_paise: wholeOf(body.price_paise, 0, 100_000_000, "Enter the price in whole paise.", "price_paise"),
    included_minutes: wholeOf(body.included_minutes, 0, 10_000_000, "Enter whole minutes.", "included_minutes"),
    overage_paise: wholeOf(body.overage_paise, 0, 1_000_000, "Enter the extra-minute price in whole paise.", "overage_paise"),
    modules: MODULES.filter((m) => modules.includes(m)) as Plan["modules"],
    sort: wholeOf(body.sort, 0, 10_000, "Enter a whole number for the order.", "sort"),
  };
}

// No delete: a plan that clients are on is switched off with active = false.
export default route({
  GET: async (req) => {
    await requirePlatform(req);
    return { plans: await list() };
  },
  PUT: async (req) => {
    const staff = await requirePlatform(req);
    const plan = planOf(bodyOf(req));
    await systemDb.query("plans?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(plan) });
    await audit({ companyId: null, actorId: staff.userId, kind: "staff", action: "plan.saved", target: plan.id, detail: { ...plan } });
    return { plans: await list() };
  },
});
