import type { ApiError } from "../../src/contracts/core.js";
import { HttpError } from "./db.js";
import { nativeCors } from "./nativeCors.js";

type Handler = (req: any, res: any) => Promise<unknown>;

/** One endpoint: export default route({ POST: async (req) => ({ ... }) }). Returned value = 200 body; errors become ApiError. */
export function route(methods: Partial<Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", Handler>>) {
  const allowed = Object.keys(methods).join(", ");
  return async (req: any, res: any) => {
    if (nativeCors(req, res, allowed)) return;
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const handler = methods[req.method as keyof typeof methods];
    const fail = (status: number, body: ApiError) => res.status(status).json(body);
    if (!handler) { res.setHeader("Allow", allowed); return fail(405, { error: "Method not allowed" }); }
    try {
      const body = await handler(req, res);
      if (!res.headersSent && !res.writableEnded) res.status(res.statusCode === 201 ? 201 : 200).json(body ?? { ok: true });
    } catch (error) {
      if (error instanceof HttpError && error.statusCode < 500) return fail(error.statusCode, { error: error.message, ...(error.field ? { field: error.field } : {}) });
      const known = error as { dbStatus?: number; dbCode?: string; cause?: unknown; message?: string };
      console.error("api error", req.url?.split("?")[0], known.dbStatus ?? "", known.dbCode ?? "", known.cause ?? known.message);
      return fail(error instanceof HttpError ? error.statusCode : 500, { error: error instanceof HttpError ? error.message : "Something went wrong on our side. Try again." });
    }
  };
}

/** The JSON body as an object; 400 for anything else. */
export function bodyOf(req: any): Record<string, unknown> {
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== "object" || Array.isArray(body) || Buffer.isBuffer(body)) throw new HttpError(400, "The request wasn't understood.");
  return body as Record<string, unknown>;
}
