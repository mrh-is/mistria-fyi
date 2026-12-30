// oxlint-disable playwright/no-raw-locators -- Contents counts, tabs, and the flyleaf have no semantic roles.
import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoRenderedApplication,
  initializeApplication,
} from "./support/application-state.js";
import { requireBox } from "./support/boxes.js";

const HOME_WIDE = 1280;

const verifyContentsPosition = async (page: Page, contents: Locator, width: number) => {
  const index = await requireBox(contents);
  const places = await requireBox(page.getByRole("region", { name: "Places to go today" }));
  const plate = await requireBox(page.locator(".bookplate"));
  expect(plate.y).toBeGreaterThanOrEqual(index.y + index.height);
  if (width === HOME_WIDE) {
    expect(index.x + index.width).toBeLessThan(places.x);
    expect(index.y).toBeLessThan(places.y + places.height);
  } else {
    expect(index.y).toBeGreaterThanOrEqual(places.y + places.height);
  }
};

/** Checks one count against its row & tab, then returns where the count ends. */
const verifyCountFits = async (link: Locator, width: number): Promise<number> => {
  const count = link.locator(".index-count");
  const box = await requireBox(count);
  const tab = await requireBox(link.locator(".index-tab"));
  const row = await requireBox(link);
  expect(await count.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width);
  // The wide layout puts the tab before the count, and a phone puts it after.
  const [left, right] = width === HOME_WIDE ? [tab, box] : [box, tab];
  expect(left.x + left.width).toBeLessThan(right.x);
  return box.x + box.width;
};

const verifyContentsAtWidth = async (page: Page, contents: Locator, width: number) => {
  await page.setViewportSize({ height: 800, width });
  await verifyContentsPosition(page, contents, width);
  const countEnds: number[] = [];
  for (const link of await contents.getByRole("link").all()) {
    countEnds.push(await verifyCountFits(link, width));
  }
  expect(Math.max(...countEnds) - Math.min(...countEnds)).toBeLessThan(1);
};

test("Home Contents counts fit beside their tabs at narrow and wide widths", async ({ page }) => {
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
  const contents = page.getByRole("navigation", { name: "Contents" });
  await expect(contents.getByRole("link")).toHaveCount(11);
  await expect(contents.getByRole("link", { name: "Renown, 100 of 100 completed" })).toBeVisible();
  await expect(
    contents.getByRole("link", { name: /^Almanac, 0 of \d,\d{3} completed$/u }),
  ).toBeVisible();
  for (const width of [360, 390, HOME_WIDE]) {
    await verifyContentsAtWidth(page, contents, width);
  }
});
