// The Android app: npm run android:build [Debug|Release]
// The web part and the phone part must name the same server, so both take it from clients/dsk/company.json.
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const type = process.argv[2] ?? "Debug";
const { site } = JSON.parse(readFileSync("clients/dsk/company.json", "utf8"));
const stop = (why) => { console.error(why); process.exit(1); };
if (!["Debug", "Release"].includes(type)) stop("Choose Debug or Release");
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(site)) stop('Set "site" in clients/dsk/company.json first: the web address without https://');
if (type === "Release" && !existsSync("android/keystore.properties")) stop("android/keystore.properties is missing: phones refuse an unsigned app");
if (existsSync(".env.local")) process.loadEnvFile(".env.local"); // what is already set wins, as in Vite
const { VITE_SUPABASE_URL: database = "", VITE_SUPABASE_PUBLISHABLE_KEY: key = "" } = process.env;
if (!database.startsWith("https://") || !key) stop("Put VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local first: without them nobody can sign in");
if (key.startsWith("sb_secret_")) stop("VITE_SUPABASE_PUBLISHABLE_KEY holds the secret key. Use the publishable one: this key is inside every copy of the app");
const run = (command, cwd = ".") => execSync(command, { cwd, stdio: "inherit", env: { ...process.env, VITE_API_URL: `https://${site}` } });
run("npm run build");
run("npx cap sync android");
run(`${process.platform === "win32" ? ".\\gradlew.bat" : "./gradlew"} :app:testDebugUnitTest :app:assemble${type}`, "android");
console.log(`\nBuilt for https://${site} and the database ${new URL(database).host}: android/app/build/outputs/apk/${type.toLowerCase()}/`);
