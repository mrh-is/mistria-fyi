import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoApplication,
  initializeApplication,
  switchTheme,
  waitForRendering,
} from "./support/application-state.js";
import type { Box } from "./support/boxes.js";
import { requireBox } from "./support/boxes.js";
import { focusedVillagerRecord, villagerRecord } from "./support/scenarios.js";
import { critical } from "./support/tags.js";

const tabThroughFeedbackAndClose = async (page: Page) => {
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close Send feedback" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
};

const openFeedbackProgressSheet = async (page: Page) => {
  await page
    .getByRole("navigation", { name: "Field guide tools" })
    .getByRole("button", { name: "Send feedback" })
    .click();
  const form = page.getByRole("dialog", { name: "Send feedback" });
  await form.getByRole("button", { name: "What the extras send" }).click();
  const card = page.getByRole("dialog", { name: "What the extras send" });
  const slip = card.getByRole("button", { name: "Peek at my progress" });
  await slip.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Your progress" });
  await expect(sheet).toBeVisible();
  return { card, form, sheet, slip };
};

const verifyProgressSheetFocusTrap = async (page: Page, sheet: Locator) => {
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press("Tab");
    await expect
      .poll(() => sheet.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
  }
  await expect(sheet.getByRole("checkbox", { name: "Attach progress" })).not.toBeChecked();
};

const closeProgressSheet = async ({
  page,
  sheet,
  card,
  slip,
}: {
  card: Locator;
  page: Page;
  sheet: Locator;
  slip: Locator;
}) => {
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(card).toBeVisible();
  await expect(slip).toBeFocused();
};

const closeExtrasAndFeedback = async (page: Page, card: Locator, form: Locator) => {
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(form).toBeVisible();
  await expect(form.getByRole("checkbox", { name: "Attach progress" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
};

const toggleQuickSettingsWithKeyboard = async (trigger: Locator, page: Page) => {
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("dialog", { name: "Quick settings" })).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Space");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
};

const searchAndCancelWithKeyboard = async (page: Page, trigger: Locator) => {
  const search = page.getByRole("textbox", { name: "Search items" });
  await expect(search).toBeFocused();
  await search.fill("turnip");
  await expect(page.getByRole("status").filter({ hasText: /\d+ results?/u })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).press("Enter");
  await expect(search).toHaveValue("");
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(trigger).toBeFocused();
};

const checkArtifactAndVerifyNextFocus = async (page: Page) => {
  const rows = page.getByRole("button", { name: /^Check (?!spoilered item)/u });
  const nextName = await rows.nth(1).getAttribute("aria-label");
  await rows.first().focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: nextName ?? "" })).toBeFocused();
};

const checkFirstArtifactAndFindUndoActions = async (page: Page) => {
  await page
    .getByRole("button", { name: /^Check (?!spoilered item)/u })
    .first()
    .click();

  const itemUndo = page.getByRole("button", { exact: true, name: "Undo" });
  const starterUndo = page.getByRole("button", { name: "Undo starter checks" });
  await expect(page.getByText("We checked off your starter items (266)")).toBeVisible();
  return { itemUndo, starterUndo };
};

const undoStarterThenItem = async (itemUndo: Locator, starterUndo: Locator, page: Page) => {
  await itemUndo.click({ trial: true });
  await starterUndo.click();

  await expect(starterUndo).toBeHidden();
  await expect(page.getByRole("button", { name: /^Artifacts, 1 of \d+ completed/u })).toBeVisible();
  await itemUndo.click();
  await expect(page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u })).toBeVisible();
};

const openVillagerListForScrubbing = async (page: Page) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState({ showSpoilers: true }));
  await gotoApplication(page, "/villagers");
};

const locateVillagerScrubTargets = async (page: Page) => {
  const initialD = page.getByRole("button", { name: "Jump to D, first villager record" });
  const initialO = page.getByRole("button", { name: "Jump to O, first villager record" });
  const initialT = page.getByRole("button", { name: "Jump to T, first villager record" });
  await initialO.click();
  await expect(focusedVillagerRecord(page, "o")).toHaveCount(1);
  await waitForRendering(page);
  const dBox = await requireBox(initialD);
  const tBox = await requireBox(initialT);
  return { dBox, initialD, initialT, tBox };
};

const startScrubbingAtD = async (page: Page, dBox: Box, initialD: Locator) => {
  await page.mouse.move(dBox.x + 12, dBox.y + dBox.height / 2);
  await page.mouse.down();
  await expect(initialD).toHaveAttribute("data-scrub-target", "true");
};

const editSkillWithEnter = async (page: Page) => {
  await gotoApplication(page, "/skills");
  await page
    .getByRole("button", { name: /Edit .+ level, currently 0 of 60/u })
    .first()
    .press("Enter");
  const skillInput = page.getByRole("spinbutton").first();
  await skillInput.fill("22");
  await skillInput.press("Enter");
  await expect(page.getByText("22 / 60").first()).toBeVisible();
};

const editMineFloorWithTab = async (page: Page) => {
  await gotoApplication(page, "/mines");
  const floorInput = page.getByRole("spinbutton", { name: "Mine floor" });
  await floorInput.fill("19");
  await floorInput.press("Tab");
  await expect(page.getByRole("group", { name: /Mine floor, 19 of/u })).toBeVisible();

  // Floor 21 is past the first seal, so the dialog must work from the keyboard too.
  await floorInput.fill("21");
  await floorInput.press("Tab");
  await page.getByRole("button", { name: "Yes, just this one" }).press("Enter");
  await expect(page.getByRole("group", { name: /Mine floor, 21 of/u })).toBeVisible();
};

const editRenownWithTab = async (page: Page) => {
  await gotoApplication(page, "/renown");
  const renownInput = page.getByRole("spinbutton", { name: "Renown level" });
  await renownInput.fill("10");
  await renownInput.press("Tab");
  await expect(page.getByRole("group", { name: /Renown level, 10 of/u })).toBeVisible();
};

test.describe("keyboard and focus accessibility: toolbar & feedback", () => {
  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light", createStoredState());
  });

  test("toolbar controls follow a predictable focus order", critical, async ({ page }) => {
    await gotoApplication(page, "/");
    const tools = page.getByRole("navigation", { name: "Field guide tools" });
    await tools.getByRole("button", { name: "Quick settings" }).focus();
    await page.keyboard.press("Tab");
    await expect(tools.getByRole("button", { name: "Send feedback" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(tools.getByRole("button", { name: "Search" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(tools.getByRole("button", { name: /^Season & weather/u })).toBeFocused();
  });

  test("feedback dialog contains focus and restores it on Escape", critical, async ({ page }) => {
    await gotoApplication(page, "/");
    const trigger = page
      .getByRole("navigation", { name: "Field guide tools" })
      .getByRole("button", { name: "Send feedback" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await tabThroughFeedbackAndClose(page);
    await expect(trigger).toBeFocused();
  });

  test("feedback extras card & preview sheet close one layer at a time", async ({ page }) => {
    await gotoApplication(page, "/");
    const { form, card, slip, sheet } = await openFeedbackProgressSheet(page);
    await verifyProgressSheetFocusTrap(page, sheet);
    await closeProgressSheet({ card, page, sheet, slip });
    await closeExtrasAndFeedback(page, card, form);
  });
});

test.describe("keyboard and focus accessibility: settings, search, & navigation", () => {
  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light", createStoredState());
  });

  test("quick settings operates with Enter and Space", async ({ page }) => {
    await gotoApplication(page, "/");
    const trigger = page.getByRole("button", { exact: true, name: "Quick settings" });
    await toggleQuickSettingsWithKeyboard(trigger, page);
    await switchTheme(page, "dark");
    await switchTheme(page, "light");
  });

  test("search supports keyboard entry, clearing, and closure", async ({ page }) => {
    await gotoApplication(page, "/");
    const trigger = page.getByRole("button", { name: "Search" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await searchAndCancelWithKeyboard(page, trigger);
  });

  test("data management links home from a category page", async ({ page }) => {
    await gotoApplication(page, "/museum");
    await page.getByRole("button", { name: "Quick settings" }).click();
    await page.getByRole("link", { name: "Data" }).click();
    await expect(page).toHaveURL(/\/data$/u);

    await page.getByRole("link", { name: "Back to home" }).press("Enter");

    await expect(page).toHaveURL(/\/en$/u);
  });
});

test.describe("keyboard and focus accessibility: tracker records", () => {
  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light", createStoredState());
  });

  test("row removal moves focus and Undo is keyboard operable", critical, async ({ page }) => {
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    await checkArtifactAndVerifyNextFocus(page);
    const undo = page.getByRole("button", { exact: true, name: "Undo" });
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  });

  test("the first check and the starter checks have separate Undo actions", async ({ page }) => {
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    const { itemUndo, starterUndo } = await checkFirstArtifactAndFindUndoActions(page);
    await undoStarterThenItem(itemUndo, starterUndo, page);
  });

  test("Villager alphabet and relationship progression preserve keyboard focus", async ({
    page,
  }) => {
    await initializeApplication(
      page,
      "light",
      createStoredState({
        progress: {
          heartLevels: { adeline: 10 },
          villagerRelationships: { adeline: "romantic" },
        },
        showSpoilers: true,
      }),
    );
    await gotoApplication(page, "/villagers");
    const letter = page.getByRole("button", { name: "Jump to A, first villager record" });
    await letter.focus();
    await page.keyboard.press("Enter");
    await expect(villagerRecord(page, "adeline")).toBeFocused();

    const proposal = villagerRecord(page, "adeline").getByRole("button", {
      name: "Record proposal",
    });
    await proposal.focus();
    await page.keyboard.press("Enter");
    await expect(
      villagerRecord(page, "adeline").getByRole("button", { name: "Record marriage" }),
    ).toBeFocused();
  });

  test("Villager pointer scrubbing follows the active letter without snapping back", async ({
    page,
  }) => {
    await openVillagerListForScrubbing(page);
    const { initialD, initialT, dBox, tBox } = await locateVillagerScrubTargets(page);
    await startScrubbingAtD(page, dBox, initialD);
    await page.mouse.move(tBox.x + 12, tBox.y + tBox.height / 2, {
      steps: 8,
    });
    await expect(focusedVillagerRecord(page, "t")).toHaveCount(1);
    await expect(initialD).toHaveAttribute("data-scrub-target", "false");
    await expect(initialT).toHaveAttribute("data-scrub-target", "true");

    await page.mouse.up();
    await expect(focusedVillagerRecord(page, "t")).toHaveCount(1);
    await expect(initialT).toHaveAttribute("data-scrub-target", "false");
  });

  test("specialized numeric records support direct keyboard editing", async ({ page }) => {
    await editSkillWithEnter(page);
    await editMineFloorWithTab(page);
    await editRenownWithTab(page);
  });
});
