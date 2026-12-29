import type { Locator, Page } from "@playwright/test";

// oxlint-disable playwright/no-raw-locators -- this geometry test measures decorative counts & ribbons without semantic roles
import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoRenderedApplication,
  initializeApplication,
} from "./support/application-state.js";
import type { Box } from "./support/boxes.js";
import { requireBox } from "./support/boxes.js";

const verifyStripeCountFits = async (parts: Locator, count: Box, ribbon: Box) => {
  for (const part of await parts.all()) {
    const box = await requireBox(part);
    expect(await part.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(box.x + box.width).toBeLessThanOrEqual(count.x + count.width);
    expect(box.x + box.width).toBeLessThanOrEqual(ribbon.x);
  }
};
const verifyStripeAndMeasureSlash = async (stripe: Locator, slashPositions: number[]) => {
  const slash = await requireBox(stripe.locator(".category-slash"));
  slashPositions.push(slash.x);
  const ribbon = await requireBox(stripe.locator("[data-category-ribbon]"));
  const count = await requireBox(stripe.locator(".category-count"));
  const parts = stripe.locator(".category-count > span");
  await verifyStripeCountFits(parts, count, ribbon);
  await expect(stripe.locator(".category-count")).not.toHaveCSS("overflow", "hidden");
};

const verifyStripeGeometryAcrossWidths = async (page: Page) => {
  for (const width of [360, 390, 1280]) {
    await page.setViewportSize({ height: 800, width });
    const slashPositions: number[] = [];
    for (const stripe of await page.locator("[data-category-stripe]").all()) {
      await verifyStripeAndMeasureSlash(stripe, slashPositions);
    }
    expect(Math.max(...slashPositions) - Math.min(...slashPositions)).toBeLessThan(1);
  }
};

test("home stripe counts fit before their ribbons", async ({ page }) => {
  await initializeApplication(
    page,
    "light",
    createStoredState({
      progress: {
        renown: 100,
      },
      showSpoilers: true,
    }),
  );
  await gotoRenderedApplication(page, "/");
  await verifyStripeGeometryAcrossWidths(page);
  await expect(page.getByRole("link", { name: /^Renown,/u })).toHaveClass(
    /category-stripe--complete/u,
  );
  await expect(
    page.getByRole("link", { name: /^Almanac,/u }).locator(".category-count"),
  ).toContainText(/\d,\d{3}/u);
});
