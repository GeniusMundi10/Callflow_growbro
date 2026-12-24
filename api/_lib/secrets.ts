import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { HttpError, type CompanyDb } from "./db.js";

// A company's provider keys, encrypted with a key that only the server has (CALLFLOW_SECRETS_KEY: 32 bytes, base64), so a
// copy of the database is not enough to read them. The company id is bound in: a value can't be moved to another company.
function masterKey() {
  const key = Buffer.from(process.env.CALLFLOW_SECRETS_KEY ?? "", "base64");
  if (key.length !== 32) throw new HttpError(503, "Saving provider keys isn't set up on the server yet.");
  return key;
}
const boundTo = (companyId: string, name: string) => Buffer.from(`${companyId}:${name}`);

export function encrypt(companyId: string, name: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv).setAAD(boundTo(companyId, name));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

export function decrypt(companyId: string, name: string, stored: string) {
  const raw = Buffer.from(stored.replace(/^v1\./, ""), "base64");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), raw.subarray(0, 12)).setAAD(boundTo(companyId, name)).setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

export async function saveSecret(db: CompanyDb, name: string, value: string) {
  await db.query("company_secrets?on_conflict=name", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ name, ciphertext: encrypt(db.companyId, name, value), updated_at: new Date().toISOString() }),
  });
}

/** For use on the server only. Never put the result in a response. */
export async function readSecret(db: CompanyDb, name: string): Promise<string | null> {
  const rows = await db.query<Array<{ ciphertext: string }>>(`company_secrets?name=eq.${encodeURIComponent(name)}&select=ciphertext&limit=1`);
  return rows[0] ? decrypt(db.companyId, name, rows[0].ciphertext) : null;
}
