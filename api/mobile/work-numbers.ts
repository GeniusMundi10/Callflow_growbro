import { route } from "../_lib/route.js";
import { companyLines, phoneCaller, storesEveryCall } from "./_lib.js";

// The phone downloads its company's own lines (not customers) and uploads only calls that involve one of them,
// unless sync_all: this agent's phone is a company phone, or the company stores every call.
export default route({ GET: async (req) => {
  const caller = await phoneCaller(req, { device: true });
  return { ok: true, numbers: await companyLines(caller.db), sync_all: storesEveryCall(caller), company_id: caller.db.companyId, company: caller.company.name };
} });
