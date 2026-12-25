import { expect, test } from "@playwright/test";

// The calling screens for any company: what each role is offered, what the plan switches off, and the first day.
const shell = (at: string, extra = "") => `/dev-shell.html?at=${at}${extra}`;
test.use({ viewport: { width: 1280, height: 844 } });
// Each test loads many pages of the dev server one after another.
test.beforeEach(() => test.slow());

test("a manager is shown no button the database would refuse", async ({ page }) => {
  await page.goto(shell("/admin/agents", "&role=owner"));
  await expect(page.getByRole("button", { name: "Edit" }).first()).toBeVisible();
  await expect(page.getByText("Company phone").first()).toBeVisible();
  await expect(page.getByText("To add someone, ask GrowBro.")).toBeVisible();
  await page.goto(shell("/admin/agents", "&role=manager"));
  await expect(page.getByText("Ravi Sample").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit|Set inactive|Reactivate|Add/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  await page.goto(shell("/admin/calls", "&role=owner&failed=1"));
  await expect(page.getByRole("button", { name: "Process 1 failed today" })).toBeVisible();
  await page.goto(shell("/admin/calls", "&role=manager&failed=1"));
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
  await expect(page.getByRole("button", { name: /failed today/ })).toHaveCount(0);

  for (const [role, offered] of [["owner", 1], ["manager", 0]] as const) {
    await page.goto(shell("/admin/clients/9876543210", `&role=${role}`));
    await page.getByRole("button", { name: /Reanalyze/ }).first().click();
    await expect(page.getByRole("button", { name: /transcri/i })).toHaveCount(offered);
  }
});

test("modules that are off leave no scores, waiting states or web pickup behind", async ({ page }) => {
  const off = "&off=ai_insights,minutes,browser_calling";
  await page.goto(shell("/admin/clients/9876543210", `&role=owner${off}`));
  await expect(page.getByRole("heading", { name: /Sample Lead/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Hot|Warm|Cold|Reanalyze)/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Call / })).toHaveCount(0);
  await expect(page.getByText(/being analysed|not been analysed|Analysis is/i)).toHaveCount(0);
  await page.goto(shell("/admin/calls", `&role=owner${off}`));
  await expect(page.getByRole("heading", { name: /Call/ }).first()).toBeVisible();
  await expect(page.getByText("Analyzed", { exact: true })).toHaveCount(0);
  await page.goto(shell("/admin/agents", `&role=owner${off}`));
  await expect(page.getByText("How routing uses people")).toHaveCount(0);
  await page.goto(shell("/agent", off));
  await expect(page.getByText("Ravi").first()).toBeVisible();
  await expect(page.locator(".lg-pickup")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Call( back)?$/ })).toHaveCount(0);
});

test("a company on its first day is told the next step on every screen", async ({ page }) => {
  const see = async (at: string, text: string, extra = "") => {
    await page.goto(shell(at, `&new=1${extra}`));
    await expect(page.getByText(text).first()).toBeVisible();
  };
  await see("/admin", "No calls yet. Ask your administrator to choose which phones sync their calls.", "&role=manager");
  await expect(page.getByText("No numbers connected yet. Ask GrowBro to connect yours.")).toBeVisible();
  await see("/admin/calls", "On the Agents page, turn on Company phone for each phone whose calls you want, or ask GrowBro to connect your numbers.", "&role=owner");
  await see("/admin/clients", "No clients yet. They appear after the first call.");
  await see("/admin/agents", "No one here yet. To add someone, ask GrowBro.", "&role=owner");
  await see("/admin/numbers", "No numbers yet. Ask GrowBro to connect your company's numbers.", "&role=owner");
  await see("/agent", "No calls yet. Ask your administrator to turn on syncing for your phone.");
});
