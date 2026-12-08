import { test, expect } from "@playwright/test";

test.describe("Site health", () => {
  test("homepage loads with no browser errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    const response = await page.goto("/");
    expect(response?.status()).toBeLessThan(400);
    await page.waitForLoadState("networkidle");
    expect(errors, `Browser errors: ${errors.join("\n")}`).toEqual([]);
  });

  test("homepage internal links resolve", async ({ page, request }) => {
    await page.goto("/");
    const hrefs = await page.locator("a[href]").evaluateAll((links) =>
      links.map((link) => (link as HTMLAnchorElement).getAttribute("href"))
        .filter((href): href is string => Boolean(href) && href!.startsWith("/")),
    );
    for (const href of [...new Set(hrefs)]) {
      const response = await request.get(href, { failOnStatusCode: false });
      expect(response.status(), `Broken internal link: ${href}`).toBeLessThan(400);
    }
  });

  test("security headers are present", async ({ request }) => {
    const response = await request.get("/");
    const headers = response.headers();
    expect(headers["x-content-type-options"] || headers["strict-transport-security"]).toBeTruthy();
  });
});

test.describe("Authentication", () => {
  test("login page renders email and password fields", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();
  });

  test("invalid login produces visible feedback", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel(/email/i).fill("not-a-real-user@example.com");
    await page.getByLabel(/password/i).fill("wrongpassword123");
    await page.getByRole("button", { name: /log in|sign in/i }).click();
    await expect(page.getByText(/invalid|incorrect|error/i)).toBeVisible({ timeout: 8000 });
  });
});

test.describe("Current product navigation", () => {
  test("primary navigation exposes the five operating areas", async ({ page }) => {
    await page.goto("/");
    for (const label of ["Today", "Plan", "Money", "Growth", "Review"]) {
      await expect(page.getByRole("link", { name: new RegExp(label, "i") }).first()).toBeVisible();
    }
  });

  test("weekly review route renders", async ({ page }) => {
    await page.goto("/reviews");
    await expect(page.getByText(/weekly review/i).first()).toBeVisible();
    await expect(page.getByText(/What went well this week/i)).toBeVisible();
  });

  test("settings exposes Google Calendar connection status", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByText(/Google Calendar/i).first()).toBeVisible();
  });

  test("Plan exposes the all-calendar event-to-task sync controls", async ({ page }) => {
    await page.goto("/plan");
    await expect(page.getByText(/Google Calendar to Plan/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Sync all events/i })).toBeVisible();
  });
});

for (const width of [390, 375]) {
  test(`mobile viewport ${width}px has no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  });
}
