import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const lead = (role: "admin" | "agent") => `/dev-shell.html?role=${role}&at=/${role === "admin" ? "admin/clients" : "agent/contacts"}/9876543210`;

for (const [label, size] of [["desktop", { width: 1440, height: 1000 }], ["mobile", { width: 390, height: 844 }]] as const) {
  test.describe(label, () => {
    test.use({ viewport: size });

    test("admin sees the journey, routing and reassign", async ({ page }) => {
      await page.goto(lead("admin"));
      await expect(page.getByRole("heading", { name: "Sample Lead" })).toBeVisible();
      await expect(page.locator(".lj-entry")).toHaveCount(6); // five calls plus "Lead created"
      await expect(page.getByText("Reassigned from Nila Sample")).toBeVisible();
      await expect(page.getByRole("button", { name: "Reassign" })).toBeVisible();
      if (label === "mobile") await page.getByRole("tab", { name: "Insights" }).click();
      await expect(page.getByRole("heading", { name: "Routing" })).toBeVisible();
      await page.screenshot({ path: `test-results/lead-journey-admin-${label}.png`, fullPage: true });
    });

    test("agent gets no routing, reassign or unassigned filter", async ({ page }) => {
      await page.goto(lead("agent"));
      await expect(page.getByRole("heading", { name: "Sample Lead" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Reassign" })).toHaveCount(0);
      if (label === "mobile") await page.getByRole("tab", { name: "Insights" }).click();
      await expect(page.getByText("Reassignment history")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Routing" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Unassigned" })).toHaveCount(0);
      await page.screenshot({ path: `test-results/lead-journey-agent-${label}.png`, fullPage: true });
    });
  });
}

test("selecting a call moves the intelligence panel and the missed filter hides connected calls", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(lead("admin"));
  const entries = page.locator(".lj-entry");
  await entries.nth(2).locator(".lj-card").click();
  await expect(entries.nth(2)).toHaveAttribute("data-on", "true");
  await expect(entries.nth(2).getByText("Call intelligence")).toBeVisible();
  await page.getByRole("button", { name: "Missed", exact: true }).click();
  await expect(entries).toHaveCount(1);
});

test("no serious accessibility violations on the lead page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(lead("admin"));
  await expect(page.getByRole("heading", { name: "Sample Lead" })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include(".lj").analyze();
  expect(violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
