import { expect, test } from "@playwright/test";

// Must be the web app's own key (WEB_API_KEY): the console shows only that key's data.
const API = process.env.API_URL ?? "http://localhost:3000";
const KEY = process.env.E2E_API_KEY;
const stamp = Date.now();
const vendor = `E2E Electricals ${stamp}`;
const other = `E2E Lifts ${stamp}`;

test.beforeAll(async ({ request }) => {
  test.skip(!KEY, "E2E_API_KEY not set");
  const headers = { authorization: `Bearer ${KEY}` };
  const phone = (n: number) => `9196${String((stamp + n) % 100_000_000).padStart(8, "0")}`;
  for (const [name, categories, n] of [
    [vendor, ["electrical"], 1],
    [other, ["lift"], 2],
  ] as const)
    expect((await request.post(`${API}/v1/vendors`, { headers, data: { name, phone: phone(n), categories } })).status()).toBe(201);
});

test("a complaint logged at the office is classified, assigned, reassigned and resolved, and shows on the dashboard", async ({ page }) => {
  await page.goto("/tickets");
  await page.getByText("Log a complaint made at the office").click();
  await page.getByLabel("Flat").fill(`E-${stamp % 1000}`);
  await page.getByLabel("Logged by").fill("E2E Office");
  await page.getByLabel("Complaint").fill(`Sparking from the switch board in the bedroom ${stamp}`);
  await page.getByRole("button", { name: "Log complaint" }).click();
  await page.waitForURL(/\/tickets\/\d+$/);

  // The worker classifies it in the background.
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("classified by keyword rules")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("heading").getByText("urgent")).toBeVisible();
  await expect(page.getByRole("cell", { name: /Assigned to E2E Electricals/ })).toBeVisible();

  await page.getByRole("combobox", { name: "Vendor" }).selectOption({ label: `${other} (other trade)` });
  await page.getByRole("combobox", { name: "Priority" }).selectOption("high");
  await page.getByLabel("Your name").fill("E2E Manager");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("cell", { name: `Assigned to ${other}` })).toBeVisible();
  await expect(page.getByRole("cell", { name: /Priority changed to high/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: /New job #\d+ at flat E-/ }).last()).toBeVisible();

  await page.getByRole("combobox", { name: "Status" }).selectOption("resolved");
  await page.getByLabel("Your name").fill("E2E Manager");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading").getByText("resolved")).toBeVisible();
  await expect(page.getByText(/within the SLA/)).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "SLA dashboard" })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(other) })).toContainText("1");
});
