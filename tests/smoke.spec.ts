import { test, expect } from "@playwright/test";

const ROUTES = ["/", "/login", "/plan", "/inbox", "/money", "/growth", "/reviews", "/settings"];

test("homepage responds and renders a MoreLifeOS title", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBeLessThan(400);
  await expect(page).toHaveTitle(/MoreLifeOS|FinanceOS/i);
  await expect(page.locator("body")).not.toContainText("This page didn't load");
  await expect(page.locator("body")).not.toContainText("Something went wrong on our end");
});

for (const route of ROUTES) {
  test(`primary route ${route} responds without a browser runtime exception`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const response = await page.goto(route);
    expect(response?.status(), `${route} returned a bad status`).toBeLessThan(400);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.locator("body")).not.toContainText("This page didn't load");
    await expect(page.locator("body")).not.toContainText("Something went wrong on our end");
    expect(pageErrors, `Uncaught browser exceptions on ${route}:\n${pageErrors.join("\n")}`).toEqual([]);
  });
}

for (const width of [390, 375]) {
  test(`mobile viewport ${width}px has no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    const hasHorizontalScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalScroll).toBe(false);
  });
}
