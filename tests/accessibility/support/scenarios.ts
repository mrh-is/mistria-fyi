import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { gotoRenderedApplication } from "./application-state.js";

const openFeedbackValidation = async (page: Page): Promise<void> => {
  const trigger = page.getByRole("button", { exact: true, name: "Send feedback" });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { exact: true, name: "Send" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("What did you wanna say?");
};

const openSearch = async (page: Page, query: string): Promise<void> => {
  const search = page.getByRole("textbox", { name: "Search items" });
  await search.fill(query);
  await expect(search).toHaveValue(query);
};

/** Ends a search the way a reader would: Escape in the always-present field. */
const closeSearch = async (page: Page): Promise<void> => {
  const search = page.getByRole("textbox", { name: "Search items" });
  await search.press("Escape");
  await expect(search).toHaveValue("");
};

const openSettingsCard = async (page: Page, name: string): Promise<void> => {
  const trigger = page.getByRole("button", { name: new RegExp(`^${name}`, "u") });
  await expect(trigger).toHaveAttribute("aria-controls", /\S+/u);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
};

/** Opens the first closed fold of `shelf`, where a locked or finished row waits. */
const openShelf = async (page: Page, shelf: string): Promise<void> => {
  await page.getByRole("button", { expanded: false, name: shelf }).first().click();
};

/** The category lens still uses the stacked paper cards during the ledger rollout. */
const openLegacyArtifacts = async (page: Page): Promise<void> => {
  await gotoRenderedApplication(page, "/everything?group=category");
  await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
};

const openVisibilityPanel = async (page: Page): Promise<void> => {
  // Scoped to the toolbar, since a page-wide button query is slow on Everything's large ledger.
  await page
    .getByRole("navigation", { name: "Field guide tools" })
    .getByRole("button", { name: /^(?:Visibility filters|Filter, \d+ sources? off)$/u })
    .click();
  await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
};

/** A villager's record card; the page anchors it by id, which has no role or accessible name. */
const villagerRecord = (page: Page, villagerId: string): Locator =>
  page.locator(`#villager-${villagerId}`);

/** Waits two frames, so rows near the screen replace their size estimates with real heights. */
const settleLayout = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve(undefined);
      });
    });
    await promise;
  });
};

/** Reads the screen in view, then moves down until the shelf's last screen has been read. */
const visitScreensFrom = async (
  shelf: Locator,
  visit: (shelf: Locator) => Promise<void>,
): Promise<void> => {
  const page = shelf.page();
  await settleLayout(page);
  await visit(shelf);
  const bottom = await shelf.evaluate((element) => element.getBoundingClientRect().bottom);
  if (bottom <= (await page.evaluate(() => globalThis.innerHeight))) {
    return;
  }
  await page.evaluate(() => {
    globalThis.scrollBy({ behavior: "instant", top: globalThis.innerHeight * 0.8 });
  });
  await visitScreensFrom(shelf, visit);
};

/** Visit each screen of a shelf in order, including rows already mounted just outside the view. */
const visitLedgerShelf = async (
  section: Locator,
  shelf: "notNow" | "todo",
  visit: (shelf: Locator) => Promise<void>,
): Promise<void> => {
  const box = section.locator(`[data-shelf="${shelf}"]`);
  await box.evaluate((element) => {
    element.scrollIntoView({ block: "start" });
  });
  await visitScreensFrom(box, visit);
};

/** Scrolls a ledger section's head to the top, so its first rows mount as a reader's would. */
const scrollToSection = async (section: Locator): Promise<void> => {
  await section.evaluate((element) => {
    element.scrollIntoView({ block: "start" });
  });
  // oxlint-disable-next-line playwright/no-raw-locators -- Wait for the section's first row box.
  await expect(section.locator("[data-ledger-fact]").first()).toBeAttached();
  await settleLayout(section.page());
};

export {
  closeSearch,
  openFeedbackValidation,
  openLegacyArtifacts,
  openSearch,
  openSettingsCard,
  openShelf,
  openVisibilityPanel,
  scrollToSection,
  settleLayout,
  villagerRecord,
  visitLedgerShelf,
};
