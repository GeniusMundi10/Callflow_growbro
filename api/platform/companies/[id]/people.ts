import { HttpError } from "../../../_lib/db.js";
import { audit, requirePlatform } from "../../../_lib/member.js";
import { addPeople } from "../../../_lib/people.js";
import { bodyOf, route } from "../../../_lib/route.js";
import { clientOf, setStep } from "../../_lib/console.js";

export default route({
  POST: async (req) => {
    const staff = await requirePlatform(req);
    const { company } = await clientOf(req);
    // Before any login is made for it.
    if (company.status === "cancelled") throw new HttpError(409, "This client is closed.");
    const results = await addPeople(company.id, bodyOf(req).people, req);
    const failed = results.filter((r) => !r.ok);
    const added = results.length - failed.length;
    await audit({ companyId: company.id, actorId: staff.userId, kind: "staff", action: "people.added", target: `${added} of ${results.length}`, detail: { added: results.filter((r) => r.ok).map((r) => r.email) } });
    if (failed.length) {
      const why = failed.slice(0, 3).map((r) => `${r.email || "a row without an email"} (${r.error})`).join(", ");
      await setStep(company.id, "team", "failed", null, `${failed.length} of ${results.length} logins failed: ${why}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}`);
    } else await setStep(company.id, "team", "done", `${added} ${added === 1 ? "login" : "logins"}`);
    return { results };
  },
});
