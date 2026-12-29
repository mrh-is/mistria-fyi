import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

export const openFeedbackValidation = async (page: Page): Promise<void> => {
  const trigger = page
    .getByRole("navigation", { name: "Field guide tools" })
    .getByRole("button", { name: "Send feedback" });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { exact: true, name: "Send" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("What did you wanna say?");
};

export const openSearch = async (page: Page, query: string): Promise<void> => {
  await page.getByRole("button", { name: "Search" }).click();
  const search = page.getByRole("textbox", { name: "Search items" });
  await search.fill(query);
  await expect(search).toHaveValue(query);
};

export const openSettingsCard = async (page: Page, name: string): Promise<void> => {
  const trigger = page.getByRole("button", { name: new RegExp(`^${name}`, "u") });
  await expect(trigger).toHaveAttribute("aria-controls", /\S+/u);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
};

/** Opens the first closed fold of `shelf`, where a locked or finished row waits. */
export const openShelf = async (page: Page, shelf: string): Promise<void> => {
  await page.getByRole("button", { expanded: false, name: shelf }).first().click();
};

export const openVisibilityPanel = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Visibility filters" }).click();
  await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
};

/** A villager's record card; the page anchors it by id, which has no role or accessible name. */
export const villagerRecord = (page: Page, villagerId: string): Locator =>
  page.locator(`#villager-${villagerId}`);

/** The villager record card whose id starts with `prefix` and currently holds focus. */
export const focusedVillagerRecord = (page: Page, prefix: string): Locator =>
  page.locator(`[id^="villager-${prefix}"]:focus`);
