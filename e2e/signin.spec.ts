import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The real app (not the dev shell) with a made-up Supabase project. Nothing leaves this computer.
const PROJECT = "https://project.supabase.test";
const SPENT = "This link has been used or is too old. Ask for a new one.";

const company = { id: "c1", name: "Demo Dental Care", status: "active", access_until: null, upload_all_calls: false, timezone: "Asia/Kolkata" };
const OWNER = { platform: false, company, role: "owner", agent_id: null, full_name: "Asha Demo", team: "sales", modules: ["crm"] };
const STAFF = { platform: true, company: null, role: null, agent_id: null, full_name: "Ravi Sample", team: null, modules: [] };
const authUser = { id: "u1", email: "asha@demo.example" };
const jwt = (aal: string) => `x.${Buffer.from(JSON.stringify({ aal })).toString("base64url")}.y`;
const session = (aal = "aal1") => ({ access_token: jwt(aal), refresh_token: `refresh-${aal}`, expires_in: 3600, user: authUser });

interface Fake {
  context?: unknown;
  /** The link has been used already. */
  spent?: boolean;
  /** How many times the password is refused before it is accepted. */
  weak?: number;
  factors?: { id: string; factor_type: string; status: string }[];
}

/** Fakes the whole network and returns what was asked of the project, e.g. "POST /auth/v1/verify". */
async function fake(page: Page, options: Fake = {}) {
  const asked: string[] = [];
  let weak = options.weak ?? 0;
  // Gives this build a project of its own, whatever is (or isn't) in the environment.
  await page.route(/\/src\/lib\/auth\.ts/, async (route) => {
    const response = await route.fetch();
    const env = JSON.stringify({ VITE_SUPABASE_URL: PROJECT, VITE_SUPABASE_PUBLISHABLE_KEY: "public-test-key" });
    const body = (await response.text()).replace(/import\.meta\.env = (\{.*?\});/, `import.meta.env = Object.assign($1, ${env});`);
    await route.fulfill({ response, body });
  });
  await page.routeWebSocket(/supabase/, () => {});
  await page.route((url) => url.hostname !== "localhost" || url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/api/")) return reply({ companies: [], plans: [] });
    if (method === "OPTIONS") return reply({});
    const path = url.pathname;
    if (url.origin !== PROJECT) return path.includes("/rest/v1/") ? reply([]) : route.abort();
    asked.push(`${method} ${path}`);
    const sent = route.request().postDataJSON() as Record<string, string> | null;
    if (path === "/rest/v1/rpc/my_context") return reply(options.context === undefined ? OWNER : options.context);
    if (path === "/auth/v1/token") return sent?.password === "wrong-password" ? reply({ msg: "Invalid login credentials" }, 400) : reply(session());
    if (path === "/auth/v1/verify") return options.spent ? reply({ msg: "Token has expired or is invalid" }, 403) : reply(session());
    if (path === "/auth/v1/user" && method === "PUT") return weak-- > 0 ? reply({ msg: "Password is known to be weak.", error_code: "weak_password" }, 422) : reply(authUser);
    if (path === "/auth/v1/user") return reply({ ...authUser, factors: options.factors ?? [] });
    if (path === "/auth/v1/factors") return reply({ id: "f-new", totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h5v5H0zM5 5h5v5H5z"/></svg>', secret: "SAMPLEKEY234567" } });
    if (path.endsWith("/challenge")) return reply({ id: "ch1" });
    if (path.endsWith("/verify")) return sent?.code === "123456" ? reply(session("aal2")) : reply({ msg: "Invalid TOTP code entered", error_code: "mfa_verification_failed" }, 422);
    return path.startsWith("/rest/v1/") ? reply([]) : reply({});
  });
  return asked;
}

/** Someone already signed in on this device. */
async function signedIn(page: Page, aal = "aal1") {
  await page.addInitScript(([stored]) => {
    if (sessionStorage.getItem("seeded")) return; // once: signing out must stay signed out
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("calldesk.auth.v1", stored);
  }, [JSON.stringify({ ...session(aal), expires_at: Math.floor(Date.now() / 1000) + 3600 })] as const);
}

/** No sideways scrolling and nothing serious for accessibility, then a picture to look at. */
async function looksRight(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const { violations } = await new AxeBuilder({ page }).include("main").analyze();
  expect(violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
  await page.screenshot({ path: `test-results/signin/${name}.png`, fullPage: true });
}

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px ${theme}`, () => {
      test.use({ viewport: { width, height: 844 } });
      test.beforeEach(async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.addInitScript((value) => localStorage.setItem("callingflow.appearance.v1", value), theme);
      });

      test("sign-in page", async ({ page }) => {
        await fake(page);
        await page.goto("/login");
        await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
        await expect(page.getByText("Ask your company's administrator for a link.")).toBeVisible();
        await expect(page.getByRole("button", { name: /Create/ })).toHaveCount(0);
        await looksRight(page, `login-${width}-${theme}`);
      });

      test("set-password page", async ({ page }) => {
        await fake(page);
        await page.goto("/set-password#t=sample-token");
        await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
        await looksRight(page, `set-password-${width}-${theme}`);
      });

      test("verify page, first time", async ({ page }) => {
        await fake(page, { context: STAFF });
        await signedIn(page);
        await page.goto("/platform");
        await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
        await looksRight(page, `verify-${width}-${theme}`);
      });
    });
  }
}

test("a wrong password says so, the right one opens the person's home", async ({ page }) => {
  await fake(page);
  await page.goto("/login");
  await page.getByLabel("Email").fill("asha@demo.example");
  await page.getByLabel("Password", { exact: true }).fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid login credentials");
  await page.getByLabel("Password", { exact: true }).fill("right-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test("an account with no company is told so and stays out", async ({ page }) => {
  await fake(page, { context: null });
  await signedIn(page);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("alert")).toHaveText("This account has no access. Ask your administrator.");
  expect(await page.evaluate(() => localStorage.getItem("calldesk.auth.v1"))).toBeNull();
});

test("a link does nothing until the button is pressed, and leaves the address bar at once", async ({ page }) => {
  const asked = await fake(page, { weak: 1 });
  await page.goto("/set-password#t=sample-token");
  await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await expect(page).toHaveURL(/\/set-password$/);
  expect(asked).toEqual([]);
  const first = page.getByLabel("New password", { exact: true }), second = page.getByLabel("Confirm new password");
  const press = page.getByRole("button", { name: "Set password and sign in" });
  await first.fill("short");
  await press.click();
  await expect(page.getByRole("alert")).toHaveText("Use at least 8 characters.");
  await first.fill("password-one");
  await second.fill("password-two");
  await press.click();
  await expect(page.getByRole("alert")).toHaveText("The passwords do not match.");
  expect(asked).toEqual([]);
  await expect(first).toHaveAttribute("type", "password");
  await page.getByLabel("Show passwords").check();
  await expect(first).toHaveAttribute("type", "text");
  await second.fill("password-one");
  await press.click(); // refused after the link was used up
  await expect(page.getByRole("alert")).toHaveText("Password is known to be weak.");
  await first.fill("a much better password");
  await second.fill("a much better password");
  await press.click();
  await expect(page).toHaveURL(/\/admin$/);
  expect(asked.filter((a) => a === "POST /auth/v1/verify")).toHaveLength(1);
});

test("a used-up link says so", async ({ page }) => {
  await fake(page, { spent: true });
  await page.goto("/set-password#t=sample-token");
  await page.getByLabel("New password", { exact: true }).fill("password-one");
  await page.getByLabel("Confirm new password").fill("password-one");
  await page.getByRole("button", { name: "Set password and sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText(SPENT);
  await page.screenshot({ path: "test-results/signin/set-password-used.png" });
});

test("without a token there is nothing to press", async ({ page }) => {
  const asked = await fake(page);
  await page.goto("/set-password");
  await expect(page.getByRole("alert")).toContainText("Open the whole link you were sent");
  await expect(page.getByRole("button", { name: /Set password/ })).toHaveCount(0);
  expect(asked).toEqual([]);
  await page.screenshot({ path: "test-results/signin/set-password-no-token.png" });
});

test("somebody else signed in on this device is signed out first", async ({ page }) => {
  const asked = await fake(page);
  await signedIn(page);
  await page.goto("/set-password#t=sample-token");
  await page.getByLabel("New password", { exact: true }).fill("password-one");
  await page.getByLabel("Confirm new password").fill("password-one");
  await page.getByRole("button", { name: "Set password and sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  expect(asked.indexOf("POST /auth/v1/logout")).toBeGreaterThan(-1);
  expect(asked.indexOf("POST /auth/v1/logout")).toBeLessThan(asked.indexOf("POST /auth/v1/verify"));
});

test("a deep link below two factors goes through the code and comes back", async ({ page }) => {
  await fake(page, { context: STAFF });
  await signedIn(page);
  await page.goto("/platform/plans");
  await expect(page).toHaveURL(/\/platform\/verify$/);
  await expect(page.getByLabel("Key")).toHaveValue("SAMPLEKEY234567");
  await page.getByLabel("6-digit code").fill("000000");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("alert")).toContainText("That code didn't work");
  await page.screenshot({ path: "test-results/signin/verify-wrong-code.png" });
  await page.getByLabel("6-digit code").fill("123456");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(/\/platform\/plans$/);
});

test("an authenticator set up earlier is asked for, not set up again, and Sign out leaves", async ({ page }) => {
  const asked = await fake(page, { context: STAFF, factors: [{ id: "f1", factor_type: "totp", status: "verified" }] });
  await signedIn(page);
  await page.goto("/platform");
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await expect(page.getByLabel("Key")).toHaveCount(0);
  expect(asked).not.toContain("POST /auth/v1/factors");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});
