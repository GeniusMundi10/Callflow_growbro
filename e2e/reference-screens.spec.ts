import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const SCREENS = { clients: "/platform", "new-client": "/platform/new", "client-detail": "/platform/clients/c1", pipeline: "/admin/pipeline" };
const shell = (at: string, extra = "") => `/dev-shell.html?at=${at}${extra}`;
const inKolkata = (days: number) => new Date(Date.now() + days * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Opens a screen and returns what is wrong with it: console errors, sideways scrolling, serious accessibility findings. */
async function problems(page: Page, url: string, theme: "light" | "dark") {
  const found: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") found.push(`console: ${message.text()}`); });
  page.on("pageerror", (error) => found.push(`page error: ${error.message}`));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((value) => localStorage.setItem("callingflow.appearance.v1", value), theme);
  await page.goto(url);
  await expect(page.locator(".lg-page h1")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const sideways = await page.evaluate(() => [document.documentElement, document.querySelector("main")!].filter((el) => el.scrollWidth > el.clientWidth).map((el) => `sideways: ${el.tagName} ${el.scrollWidth} > ${el.clientWidth}`));
  const { violations } = await new AxeBuilder({ page }).include(".lg-page").analyze();
  const serious = violations.filter((v) => v.impact === "critical" || v.impact === "serious").flatMap((v) => v.nodes.slice(0, 3).map((node) => `${v.id}: ${node.target} ${node.failureSummary?.split("\n")[1] ?? ""}`));
  return [...found, ...sideways, ...serious];
}

for (const width of [390, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });
    for (const [name, at] of Object.entries(SCREENS)) {
      for (const theme of ["light", "dark"] as const) test(`${name}, ${theme}`, async ({ page }) => { expect(await problems(page, shell(at), theme)).toEqual([]); });
      for (const view of ["loading", "empty", "error", "long"]) test(`${name}, ${view}`, async ({ page }) => { expect(await problems(page, shell(at, `&view=${view}`), "light")).toEqual([]); });
    }
    for (const step of ["owner", "plan", "team", "review"]) test(`new-client, ${step} step`, async ({ page }) => { expect(await problems(page, shell("/platform/new", `&step=${step}`), "dark")).toEqual([]); });
    for (const view of ["done", "failed", "refused"]) test(`new-client, ${view}`, async ({ page }) => { expect(await problems(page, shell("/platform/new", `&view=${view}`), "light")).toEqual([]); });
  });
}

// ---- Pipeline ----

test("one arrow key never moves a lead: the stage list is browsed first, and only Enter chooses", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  const column = (name: string) => page.getByRole("region", { name });
  const move = page.getByRole("button", { name: "Move Dev Mock to" });
  await move.focus();
  await page.keyboard.press("Enter");
  const list = page.locator(".lg-menu");
  await expect(list.getByRole("button").first()).toBeFocused();
  for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "End", "ArrowUp", "ArrowUp"]) await page.keyboard.press(key);
  await expect(column("Quoted").getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible(); // browsing moved nothing
  await expect(list.getByRole("button").nth(3)).toBeFocused(); // down three, End (the last of 6), up twice
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(move).toBeFocused();
  await expect(column("Quoted").getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp"); // Won
  await page.keyboard.press("Enter");
  await expect(column("Won").getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Move Dev Mock to" })).toBeFocused();
  await expect(page.locator(".lg-toast")).toHaveText(/Moved to Won/);
  await page.locator(".lg-toast").getByRole("button", { name: "Undo" }).click();
  await expect(column("Quoted").getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
});

test("losing a lead asks why", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  const column = (name: string) => page.getByRole("region", { name });
  await page.getByRole("button", { name: "Move Dev Mock to" }).click();
  await page.locator(".lg-menu").getByRole("button", { name: "Lost" }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Move to Lost" });
  await expect(confirm).toBeDisabled();
  await expect(page.getByLabel("Why was it lost?")).toBeFocused(); // the dialog opens on its reason field
  await page.getByLabel("Why was it lost?").fill("Chose another supplier");
  await confirm.click();
  await expect(column("Lost").getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
});

test("a lead moves by dragging", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  await page.locator("#card-l5").dragTo(page.getByRole("region", { name: "Qualified" }));
  await expect(page.getByRole("region", { name: "Qualified" }).getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
});

test("a refused move puts the card back and says why", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline", "&view=refused"));
  await page.getByRole("button", { name: "Move Dev Mock to" }).click();
  await page.locator(".lg-menu").getByRole("button", { name: "Won" }).click();
  await expect(page.getByRole("region", { name: "Won" }).getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't move that lead. Try again." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Quoted" }).getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
});

test("the calls' suggestion opens the list with that stage first instead of moving", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  await page.getByRole("button", { name: /Calls suggest Negotiating/ }).click();
  const first = page.locator(".lg-menu").getByRole("button").first();
  await expect(first).toHaveText(/Negotiating/);
  await expect(first).toBeFocused();
  await expect(page.getByRole("region", { name: "Quoted" }).getByRole("button", { name: "Lila Dummy", exact: true })).toBeVisible();
});

test("search finds a lead by name, company or number, and won or lost leads are never overdue", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  await page.getByLabel("Search leads").fill("mock");
  await expect(page.getByRole("button", { name: "Dev Mock", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Asha Demo", exact: true })).toHaveCount(0);
  await page.getByLabel("Search leads").fill("98100 00100");
  await expect(page.getByRole("button", { name: "Asha Demo", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dev Mock", exact: true })).toHaveCount(0);
  await page.getByLabel("Search leads").fill("nobody at all");
  await expect(page.getByRole("heading", { name: "No lead matches" })).toBeVisible();
  // Uma Demo (won) and Zoya Mock (lost) have follow-up dates in the past, and are still not overdue.
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(".lg-eyebrow")).toHaveText(/14 leads · 3 overdue/i);
  await expect(page.locator("#card-l11")).toContainText("Follow up"); // Uma Demo
  await expect(page.locator("#card-l11")).not.toContainText("Overdue since");
  await page.getByRole("button", { name: /Overdue/ }).click();
  await expect(page.locator("#card-l11")).toHaveCount(0);
  await expect(page.locator("#card-l13")).toHaveCount(0); // Zoya Mock
});

// ---- New client ----

test("the new-client steps refuse bad input, keep it when going back, and create once", async ({ page }) => {
  await page.goto(shell("/platform/new"));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Company name")).toBeFocused();
  await expect(page.getByText("Enter the company's name")).toBeVisible();
  await page.getByLabel("Company name").fill("Sample Spices");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Owner", level: 2 })).toBeFocused(); // every step starts on its heading
  await page.getByLabel("Owner's full name").fill("Asha Demo");
  await page.getByLabel("Email").fill("asha@sample.example");
  await page.getByLabel("Mobile").fill("98100 00001");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Company name")).toHaveValue("Sample Spices");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("asha@sample.example");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel(/Growth/).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Paste or upload a list" }).click();
  await page.getByLabel("People, one per line").fill("Ravi Sample,ravi@sample.example,9810000002,manager,sales\nMeera Example,asha@sample.example,9810000003,agent,sales");
  await expect(page.getByText("Found 2 people, 1 needs fixing")).toBeVisible();
  await page.getByRole("button", { name: "Add 2 people" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("1 person needs fixing before you continue.")).toBeVisible();
  await page.getByLabel("Email, person 2").fill("meera@sample.example");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("₹6,495 a month, before GST")).toBeVisible(); // 5 seats at ₹1,299
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { name: "Sample Spices is ready" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Link for Asha Demo" })).toBeVisible();
});

test("Enter pressed twice on Team doesn't create the client", async ({ page }) => {
  await page.goto(shell("/platform/new", "&step=team&clean=1"));
  await page.getByRole("button", { name: "Continue" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Review", level: 2 })).toBeFocused();
  await page.keyboard.press("Enter"); // the key that moved on must not also create
  await page.waitForTimeout(1200); // longer than the sample's creating time
  await expect(page.getByRole("heading", { name: "Review", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /is ready/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { name: "Demo Dental Care is ready" })).toBeVisible();
});

test("any finished step can be reopened, Review included, and a draft survives a reload", async ({ page }) => {
  await page.goto(shell("/platform/new", "&step=review"));
  const steps = page.getByRole("navigation", { name: "New client steps" });
  await steps.getByRole("button", { name: /Company/ }).click();
  await expect(page.getByRole("heading", { name: "Company", level: 2 })).toBeFocused();
  await expect(steps.getByRole("button", { name: /Review/ })).toBeVisible();
  await steps.getByRole("button", { name: /Review/ }).click();
  await expect(page.getByRole("heading", { name: "Review", level: 2 })).toBeVisible();
  await page.goto(shell("/platform/new"));
  await page.getByLabel("Company name").fill("Sample Spices");
  await page.reload();
  await expect(page.getByLabel("Company name")).toHaveValue("Sample Spices");
});

test("what the server refused is on its field, focused, and goes when the field changes", async ({ page }) => {
  await page.goto(shell("/platform/new", "&view=refused"));
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "Another client already uses this owner's email." })).toHaveCount(1); // the banner; the field's own copy is not an alert
  await page.getByLabel("Email").fill("someone.else@demo-dental.example");
  await expect(page.getByText("Another client already uses this owner's email.")).toHaveCount(0);
});

test("more people than seats stop Continue, and one click sets the seats", async ({ page }) => {
  await page.goto(shell("/platform/new", "&view=long&step=team"));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Team", level: 2 })).toBeVisible();
  await expect(page.getByText(/Not enough seats for everyone/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Set seats to 25" })).toBeFocused();
  await page.getByRole("button", { name: "Set seats to 25" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Review", level: 2 })).toBeVisible();
});

test("removing a person keeps the keyboard in the list", async ({ page }) => {
  await page.goto(shell("/platform/new", "&step=team"));
  await page.getByRole("button", { name: "Remove person 1" }).click();
  await expect(page.getByRole("button", { name: "Remove person 1" })).toBeFocused();
  await page.getByRole("button", { name: "Remove person 1" }).click();
  await page.getByRole("button", { name: "Remove person 1" }).click();
  await expect(page.getByRole("button", { name: "Add person" })).toBeFocused();
});

test("the result page offers every link at once, and asks before it is left with one uncopied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(shell("/platform/new", "&view=done"));
  await page.getByRole("button", { name: "Open client" }).click();
  const leave = page.getByRole("dialog", { name: "Leave without copying every link?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "Clients" }).first().click(); // any link out asks too
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Copy all links" }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.split("\n")).toHaveLength(3);
  expect(text.split("\n")[0]).toMatch(/^Asha Demo, asha@demo-dental\.example, https:\/\/callflow\.example\/set-password#t=/);
  await page.getByRole("button", { name: "Open client" }).click();
  await expect(page.getByRole("heading", { name: "Demo Dental Care", level: 1 })).toBeVisible();
});

test("a refused person is fixed on the result page and gets a link", async ({ page }) => {
  await page.goto(shell("/platform/new", "&view=failed"));
  await page.getByRole("button", { name: "Fix and try again: Meera Example" }).click();
  const panel = page.getByRole("dialog", { name: "Fix and try again" });
  await expect(panel.getByLabel("Full name")).toHaveValue("Meera Example");
  await expect(panel.getByLabel("Email")).toHaveValue("meera@demo-dental.example");
  await expect(panel.getByText("This email already has a login")).toBeVisible();
  await panel.getByLabel("Email").fill("meera.new@demo-dental.example");
  await panel.getByRole("button", { name: "Create login" }).click();
  await expect(page.getByRole("textbox", { name: "Link for Meera Example" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Fix and try again/ })).toHaveCount(0);
});

// ---- Client detail ----

test("the side panel keeps the keyboard and gives it back", async ({ page }) => {
  await page.goto(shell("/platform/clients/c1"));
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Change end date" }).click();
  const panel = page.getByRole("dialog", { name: "Change end date" });
  for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Actions" })).toBeFocused();
});

test("the end date says how a change compares before it is saved, and can be removed", async ({ page }) => {
  await page.goto(shell("/platform/clients/c2")); // a trial that ends in 9 days
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Change end date" }).click();
  const panel = page.getByRole("dialog", { name: "Change end date" });
  await panel.getByLabel("Access until the end of").fill(inKolkata(1));
  await expect(panel.getByText("8 days earlier than now")).toBeVisible();
  await panel.getByLabel("Reason").fill("Asked to stop early");
  await panel.getByLabel("No end date").check();
  await expect(panel.getByText(/Removes the end date/)).toBeVisible();
  await panel.getByRole("button", { name: "Save end date" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText("No end date", { exact: true })).toBeVisible();
  await page.goto(shell("/platform/clients/c1")); // no end date to begin with
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Change end date" }).click();
  await page.getByRole("dialog", { name: "Change end date" }).getByLabel("Access until the end of").fill(inKolkata(3));
  await expect(page.getByRole("dialog").getByText("This client has no end date now")).toHaveCount(2); // the hint and the comparison
});

test("Cancel, the close button and Esc do nothing while a change is being saved", async ({ page }) => {
  await page.goto(shell("/platform/clients/c1", "&slow=1"));
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Suspend" }).click();
  const dialog = page.getByRole("dialog", { name: "Suspend Demo Dental Care?" });
  await expect(dialog.getByLabel("Reason (kept in the record)")).toBeFocused();
  await dialog.getByLabel("Reason (kept in the record)").fill("Unpaid invoice");
  await dialog.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Suspending…" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Close" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCount(0, { timeout: 5000 }); // the reply closes it
  await expect(page.getByText("Suspended. People can still read their calls")).toBeVisible();
});

test("a switch moves at once, shows it is busy, and goes back with the reason beside it when refused", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(shell("/platform/clients/c1", "&view=refused&slow=1"));
  const calling = page.getByRole("switch", { name: "Browser calling" });
  await calling.scrollIntoViewIfNeeded();
  await expect(calling).toHaveAttribute("aria-checked", "false");
  await calling.click();
  await expect(calling).toHaveAttribute("aria-checked", "true"); // at once
  await expect(calling).toHaveAttribute("aria-busy", "true");
  await expect(calling).toHaveAttribute("aria-checked", "false", { timeout: 4000 }); // and back
  const reason = page.getByRole("alert").filter({ hasText: "Couldn't save that. Try again." });
  await expect(reason).toBeVisible();
  await expect(reason).toBeInViewport();
});

test("a refused new link says so beside its button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(shell("/platform/clients/c1", "&view=refused"));
  const button = page.getByRole("button", { name: "New link for Ravi Sample" });
  await button.scrollIntoViewIfNeeded();
  await button.click();
  const reason = page.getByRole("alert").filter({ hasText: "Couldn't save that. Try again." });
  await expect(reason).toBeVisible();
  await expect(reason).toBeInViewport();
});

test("a client gets a new person and a new owner, each with a link", async ({ page }) => {
  await page.goto(shell("/platform/clients/c1"));
  await page.getByRole("button", { name: "Add person" }).click();
  const add = page.getByRole("dialog", { name: "Add person" });
  await add.getByRole("button", { name: "Create login" }).click();
  await expect(add.getByText("Enter a valid email")).toBeVisible();
  await add.getByLabel("Full name").fill("Uma Sample");
  await add.getByLabel("Email").fill("asha@demo-dental.example");
  await add.getByLabel("Mobile").fill("98100 00077");
  await expect(add.getByText("Same email twice")).toBeVisible();
  await add.getByLabel("Full name").fill("ravi sample");
  await expect(add.getByText("Same name twice")).toBeVisible();
  await add.getByLabel("Full name").fill("Uma Sample");
  await add.getByLabel("Email").fill("uma@demo-dental.example");
  await expect(add.getByLabel("Team")).toHaveValue("sales"); // the company's own teams
  await add.getByRole("button", { name: "Create login" }).click();
  await expect(page.getByRole("textbox", { name: "Link for Uma Sample" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Replace owner" }).click();
  const owner = page.getByRole("dialog", { name: "Replace owner" });
  await owner.getByLabel("Full name").fill("Vani Example");
  await owner.getByLabel("Email").fill("vani@demo-dental.example");
  await owner.getByLabel("Mobile").fill("98100 00078");
  await owner.getByRole("button", { name: "Replace owner" }).click();
  await expect(owner.getByText("Say why the owner is changing")).toBeVisible();
  await owner.getByLabel("Reason").fill("Owner left");
  await owner.getByRole("button", { name: "Replace owner" }).click();
  await expect(page.getByRole("textbox", { name: "Link for Vani Example" })).toBeVisible();
});

test("a person whose details were refused is listed with a way to fix them", async ({ page }) => {
  await page.goto(shell("/platform/clients/c1"));
  await page.getByRole("button", { name: "Add person" }).click();
  const add = page.getByRole("dialog", { name: "Add person" });
  await add.getByLabel("Full name").fill("Uma Sample");
  await add.getByLabel("Email").fill("taken@demo-dental.example");
  await add.getByLabel("Mobile").fill("98100 00077");
  await add.getByRole("button", { name: "Create login" }).click();
  await expect(add.getByText("This email already has a login.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Not added yet")).toBeVisible();
  await page.getByRole("button", { name: "Fix and try again: Uma Sample" }).click();
  const fix = page.getByRole("dialog", { name: "Fix and try again" });
  await expect(fix.getByLabel("Full name")).toHaveValue("Uma Sample");
  await fix.getByLabel("Email").fill("uma@demo-dental.example");
  await fix.getByRole("button", { name: "Create login" }).click();
  await expect(page.getByRole("textbox", { name: "Link for Uma Sample" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Not added yet")).toHaveCount(0);
});

test("the client's pages keep Clients lit in the menu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const clients = page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Clients" });
  for (const at of ["/platform", "/platform/new", "/platform/clients/c1"]) { await page.goto(shell(at)); await expect(clients).toHaveAttribute("aria-current", "page"); }
});

// ---- Clients ----

test("the clients list sorts by its headings and filters to the ones needing attention", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(shell("/platform"));
  const rows = page.locator("tbody tr");
  await expect(page.getByText(/^ends \d/).first()).toBeVisible(); // under Trial and Payment due
  const heading = page.getByRole("columnheader", { name: "Client" });
  await heading.getByRole("button").click();
  await expect(heading).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText("Demo Dental Care");
  await heading.getByRole("button").click();
  await expect(heading).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("Trial Travels");
  await page.getByLabel("Status", { exact: true }).selectOption("attention");
  await expect(rows).toHaveCount(3); // an unfinished setup, payment due, an unfinished setup
  await expect(rows.filter({ hasText: "Placeholder Properties" })).toHaveCount(1);
});

// ---- Routes ----

test("switched-off modules and closed pages say why, and offer the way home", async ({ page }) => {
  await page.goto(shell("/admin/pipeline", "&off=crm"));
  await expect(page.getByRole("heading", { name: "Pipeline and follow-ups isn't part of your plan", level: 1 })).toBeVisible();
  await expect(page.getByText("Ask GrowBro to switch it on.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Pipeline" })).toHaveCount(0);
  await page.goto(shell("/admin/settings/billing", "&role=admin"));
  await expect(page.getByRole("heading", { name: "You don't have access to this page", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Billing" })).toHaveCount(0);
  await page.goto(shell("/admin/settings/billing", "&role=owner"));
  await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
});

test("Numbers & routing follows its menu item", async ({ page }) => {
  await page.goto(shell("/admin/numbers", "&role=manager"));
  await expect(page.getByRole("heading", { name: "You don't have access to this page", level: 1 })).toBeVisible();
  await page.goto(shell("/admin/numbers", "&role=owner&off=browser_calling"));
  await expect(page.getByRole("heading", { name: "Browser calling isn't part of your plan", level: 1 })).toBeVisible();
});

test("settings on a phone never shows the wrong page as selected", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(shell("/admin/settings/people", "&role=admin"));
  await expect(page.getByLabel("Settings page")).toHaveValue("/admin/settings/people");
  await page.goto(shell("/admin/settings/billing", "&role=admin")); // closed to an admin
  await expect(page.getByLabel("Settings page")).toHaveValue("");
});

test("a phone shows five menu items and keeps the rest under More", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(shell("/admin/pipeline"));
  await expect(page.locator(".lg-pillitem")).toHaveCount(5);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Agents" }).click();
  await expect(page.getByText("The people in your company who take and make calls")).toBeVisible();
  await page.goto(shell("/admin/calls", "&off=crm"));
  await expect(page.locator(".lg-pillitem")).toHaveCount(5); // without the CRM pages: overview, calls, clients, agents and More
});
