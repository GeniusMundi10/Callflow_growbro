import type { CompanyAction, CompanyDetail } from "../../../../src/contracts/platform.js";
import { companyDb, HttpError, systemDb } from "../../../_lib/db.js";
import { audit, requirePlatform } from "../../../_lib/member.js";
import { contactOf, linkFor, withLogin } from "../../../_lib/people.js";
import { bodyOf, route } from "../../../_lib/route.js";
import { clientOf, createdWith, isUuid, MODULES, setStep, setUpOwner, textOf, wholeOf } from "../../_lib/console.js";

type ActionName = CompanyAction["action"];
type Log = (action: string, target: string | null, detail?: Record<string, unknown>) => Promise<void>;
interface Context { client: CompanyDetail; body: Record<string, unknown>; req: any; log: Log }

const reasonOf = (body: Record<string, unknown>) => textOf(body.reason, 1, 300, "Give a reason.", "reason");
const closed = () => new HttpError(409, "This client is closed.");

/** Changes the company's own row, never a cancelled one. */
async function change(companyId: string, values: Record<string, unknown>) {
  const rows = await systemDb.query(`companies?id=eq.${companyId}&status=neq.cancelled`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(values) });
  if (!rows.length) throw closed();
}

/** One per CompanyAction in the contract. A returned link goes into the answer. */
const ACTIONS: Record<ActionName, (context: Context) => Promise<{ link: string | null } | void>> = {
  async retry_step({ client, body, req, log }) {
    const { id, status } = client.company;
    if (status === "cancelled") throw closed();
    if (body.step === "team") throw new HttpError(409, "Add the missing people again.");
    if (body.step === "phone") throw new HttpError(409, "Phone setup comes later.");
    if (body.step === "company") throw new HttpError(409, "That step is already done.");
    if (body.step !== "owner" && body.step !== "defaults") throw new HttpError(400, "The request wasn't understood.", "step");
    const first = await createdWith(id);
    if (body.step === "defaults") {
      const known = await systemDb.query(`industry_templates?key=eq.${encodeURIComponent(first?.industry ?? "")}&select=key`);
      await companyDb(id).rpc("seed_company", { p_template: known.length ? first!.industry : "general_sales" });
      await setStep(id, "defaults", "done");
      await log("step.retried", "defaults");
      return;
    }
    if (!first) throw new HttpError(409, "The owner's details weren't kept. Use Replace owner.");
    const link = await setUpOwner(id, first.owner, req);
    await log("step.retried", "owner");
    return { link };
  },

  async suspend({ client, body, log }) {
    const reason = reasonOf(body);
    await change(client.company.id, { status: "suspended" });
    await log("client.suspended", null, { reason });
  },

  async resume({ client, body, log }) {
    const reason = reasonOf(body);
    const { id, status } = client.company;
    if (status === "cancelled") throw closed();
    if (status !== "suspended") throw new HttpError(409, "This client isn't suspended.");
    const [current] = await companyDb(id).query<{ status: string }[]>("subscriptions?status=in.(trialing,active,past_due)&select=status");
    await change(id, { status: current?.status === "active" || current?.status === "past_due" ? current.status : "trial" });
    await log("client.resumed", null, { reason });
  },

  async extend({ client, body, log }) {
    const reason = reasonOf(body);
    let until: string | null = null;
    if (body.until !== null) {
      const at = typeof body.until === "string" ? Date.parse(body.until) : NaN;
      if (!(at > Date.now())) throw new HttpError(400, "Choose a date that hasn't passed.", "until");
      until = new Date(at).toISOString();
    }
    await change(client.company.id, { access_until: until });
    await log("end_date.changed", until?.slice(0, 10) ?? "No end date", { reason, was: client.company.access_until });
  },

  async set_module({ client, body, log }) {
    const { id, status } = client.company;
    if (status === "cancelled") throw closed();
    const { module, enabled } = body;
    if (typeof module !== "string" || !MODULES.includes(module) || typeof enabled !== "boolean") throw new HttpError(400, "Choose from the listed modules.", "module");
    await companyDb(id).query("company_modules?on_conflict=module", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ module, enabled, source: "override" }) });
    await log(enabled ? "module.switched_on" : "module.switched_off", module);
  },

  async set_plan({ client, body, log }) {
    const plan = textOf(body.plan_id, 1, 30, "Choose a plan.", "plan_id");
    const seats = wholeOf(body.seats, 1, 1000, "Enter 1 to 1,000 seats.", "seats");
    await companyDb(client.company.id).rpc("set_company_plan", { p_plan: plan, p_seats: seats });
    await log("plan.changed", plan, { seats });
  },

  async new_link({ client, body, req, log }) {
    // Looked for among this client's own people, so another client's person is simply not there.
    const person = isUuid(body.user_id) ? client.people.find((p) => p.user_id === body.user_id && p.active) : undefined;
    if (!person) throw new HttpError(404, "There is no such person here.");
    const link = await linkFor(client.company.id, person.user_id, person.email, req);
    await log("link.made", person.full_name, { user_id: person.user_id });
    return { link };
  },

  async replace_owner({ client, body, req, log }) {
    const reason = reasonOf(body);
    const owner = contactOf(body);
    const { id, status } = client.company;
    if (status === "cancelled") throw closed();
    const userId = await withLogin(id, owner, (user) => companyDb(id).rpc("replace_owner", { p_user: user, p: owner }));
    // Recorded before the link: the owner has changed even if making the link fails.
    await log("owner.replaced", owner.full_name, { reason, user_id: userId });
    await setStep(id, "owner", "waiting", "Link ready to send");
    return { link: await linkFor(id, userId, owner.email, req) };
  },
};

export default route({
  POST: async (req) => {
    const staff = await requirePlatform(req);
    const client = await clientOf(req);
    const body = bodyOf(req);
    if (!Object.hasOwn(ACTIONS, String(body.action))) throw new HttpError(400, "The request wasn't understood.", "action");
    const log: Log = (action, target, detail) => audit({ companyId: client.company.id, actorId: staff.userId, kind: "staff", action, target, detail });
    const extra = await ACTIONS[body.action as ActionName]({ client, body, req, log });
    return { company: await clientOf(req), ...extra };
  },
});
