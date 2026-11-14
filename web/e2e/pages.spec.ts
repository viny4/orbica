import { test, expect } from "@playwright/test";

// Smoke tests: every primary page must render without a server error and show
// its main heading. Catches build/route/SSR regressions across the whole app.
test.describe("core pages", () => {
  test("homepage shows the live hero + doors", async ({ page }) => {
    // Check the status too: from 2026-10-14 the homepage answered 500 while
    // browsers silently rebuilt it client-side, so the content checks passed.
    const res = await page.goto("/");
    expect(res?.status(), "/ should not error").toBeLessThan(400);
    await expect(page).toHaveTitle(/Orbica/i);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/satellites are above Earth right now/i);
    await expect(page.getByRole("button", { name: /what's over me/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Track it live/i })).toBeAttached();
  });

  for (const path of ["/rockets", "/satellites", "/agencies", "/timeline", "/upcoming", "/intel"]) {
    test(`page ${path} loads`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status(), `${path} should not error`).toBeLessThan(400);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }
});
