import { expect, test, type Page } from "@playwright/test";

// Visual regression for the Routes Map modal: Bukhari 1 (34 routes,
// wrapped generations) and Muslim 9 (broken chain) on desktop and
// mobile. Determinism: fixed viewports per project, animations
// disabled, screenshots taken only after data-layout-ready="true"
// (layout computed and initial spine focus applied).

async function openRoutesMap(page: Page, hadith: "bukhari1" | "muslim9") {
  await page.goto("/");
  await page.addStyleTag({
    content: "* { animation: none !important; transition: none !important; }",
  });
  await page.waitForFunction(() => document.querySelector(".detail h2")?.textContent?.includes("Bukhari 1"));
  if (hadith === "muslim9") {
    await page.locator("button", { hasText: /^Sahih Muslim 9(?!\d)/ }).first().click();
    await page.waitForFunction(() => document.querySelector(".detail h2")?.textContent?.includes("Muslim 9"));
  }
  await page.getByRole("button", { name: /Explore routes/i }).click();
  await page.waitForSelector('[data-layout-ready="true"]');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

test("Bukhari 1 routes map", async ({ page }) => {
  await openRoutesMap(page, "bukhari1");
  await expect(page.locator(".routes-modal")).toHaveScreenshot("bukhari1-routes-map.png");
});

test("Muslim 9 routes map", async ({ page }) => {
  await openRoutesMap(page, "muslim9");
  await expect(page.locator(".routes-modal")).toHaveScreenshot("muslim9-routes-map.png");
});

test("Bukhari 1 narrator drawer keeps the spine in view", async ({ page }) => {
  await openRoutesMap(page, "bukhari1");
  await page.locator(".map-node", { hasText: "Yahya ibn Sa'id al-Ansari" }).click();
  await page.waitForSelector(".routes-drawer");
  await page.waitForTimeout(250);
  await expect(page.locator(".routes-modal")).toHaveScreenshot("bukhari1-drawer.png");
});
