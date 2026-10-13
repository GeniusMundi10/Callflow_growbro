// Flags drift between docs/CODEMAP.md and the repo. Exit 0 always (advisory).
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const map = readFileSync("docs/CODEMAP.md", "utf8");
const tracked = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(Boolean);
const skip = /^(android\/(app\/src\/(main\/res|androidTest|test)|gradle)|package-lock|public\/|src\/assets\/|.*\.test\.tsx?$|.*\.gitignore$|android\/(.*\.gradle|.*\.xml|.*\.pro)|package\.json|postcss|tsconfig)/;
// a file counts as documented if its repo path or its basename (sans ext) appears in the map
const documented = (f) => map.includes(f) || map.includes(f.split("/").pop().replace(/\.[^.]+$/, ""));
const missing = tracked.filter((f) => !skip.test(f) && !documented(f));
const stale = [...map.matchAll(/`((?:src|api|ops|docs|supabase|android|scripts)\/[\w./\[\]-]+\.\w+)`/g)]
  .map((m) => m[1]).filter((p) => !existsSync(p));

console.log(missing.length ? `Not in CODEMAP:\n  ${missing.join("\n  ")}` : "All tracked files covered.");
if (stale.length) console.log(`Paths in CODEMAP that no longer exist:\n  ${[...new Set(stale)].join("\n  ")}`);
try { console.log("\nLast merge/pull changed:\n" + execSync("git diff --stat ORIG_HEAD HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch {}
