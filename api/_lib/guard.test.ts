import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The service key skips every database rule. This list is the whole attack surface for "forgot the company":
// adding a file to it needs a reason and a review.
const files = readdirSync("api", { recursive: true, encoding: "utf8" }).map((file) => `api/${file.replace(/\\/g, "/")}`)
  .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !/\.test\.ts$/.test(file));
const using = (pattern: RegExp) => files.filter((file) => pattern.test(readFileSync(file, "utf8"))).sort();

/** May look across companies, because finding the company is their job. The GrowBro console may too. */
const ACROSS_COMPANIES = [
  "api/_lib/db.ts", "api/_lib/member.ts",
  "api/_lib/people.ts", // makes logins, which exist outside any company until add_person() puts them in one
  "api/analytics/process-pending.ts", // the job picker: next_ai_jobs() says which company each job belongs to
];

it("only db.ts reads the service key", () => {
  expect(using(/SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/)).toEqual(["api/_lib/db.ts"]);
});
it("only db.ts talks to the database", () => {
  // Also catches a file that borrows an old helper's key instead of reading it itself.
  expect(using(/\/(rest|auth|storage)\/v1\b/)).toEqual(["api/_lib/db.ts"]);
});
it("nobody borrows the console's view of every company", () => {
  expect(using(/from "[./]*\/platform\//).filter((file) => !file.startsWith("api/platform/"))).toEqual([]);
});
it("only the listed files may see every company at once", () => {
  expect(using(/\bsystemDb\b/).filter((file) => !file.startsWith("api/platform/") && !ACROSS_COMPANIES.includes(file))).toEqual([]);
});
