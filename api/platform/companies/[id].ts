import { requirePlatform } from "../../_lib/member.js";
import { route } from "../../_lib/route.js";
import { clientOf } from "../_lib/console.js";

export default route({
  GET: async (req) => {
    await requirePlatform(req);
    return clientOf(req);
  },
});
