// Opens a CallFlow recording from Zoho CRM. The link stored on the Zoho call
// carries an HMAC signature; each click mints a fresh 10-minute signed URL for
// the private Supabase object, so recordings are never publicly listable.
import { verifyRecordingSignature } from "./_lib/callBuilder.js";
import { q, sb, signedStorageUrl } from "./_lib/supabase.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(req: any, res: any) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const id = String(req.query?.id || "");
  const sig = String(req.query?.sig || "");
  const secret = process.env.CALLFLOW_ZOHO_LINK_SECRET || process.env.CALLINGFLOW_INTEGRATION_SECRET;
  if (!secret) return res.status(503).json({ error: "Recording links are not configured" });
  if (!UUID.test(id) || !verifyRecordingSignature(id, sig, secret)) return res.status(403).json({ error: "Invalid recording link" });
  try {
    const rows = await sb<Array<{ storage_bucket: string | null; storage_path: string | null; upload_status: string | null }>>(
      `/rest/v1/call_recordings?id=eq.${q(id)}&select=storage_bucket,storage_path,upload_status&limit=1`,
    );
    const row = rows[0];
    if (!row?.storage_path || row.upload_status !== "uploaded") return res.status(404).json({ error: "Recording not available" });
    const url = await signedStorageUrl(row.storage_bucket || "call-recordings", row.storage_path, 600);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    return res.redirect(302, url);
  } catch {
    return res.status(502).json({ error: "Recording is temporarily unavailable" });
  }
}
