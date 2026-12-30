import { readFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoApplication,
  initializeApplication,
} from "./support/application-state.js";
import {
  closeSearch,
  openSearch,
  openVisibilityPanel,
  scrollToSection,
  settleLayout,
  visitLedgerShelf,
} from "./support/scenarios.js";
import { completedFixtureBugs, useSmallAlmanac } from "./support/small-almanac.js";

const openFirstPlaceFromHome = async (page: Page, touch: boolean) => {
  const link = page
    .getByRole("region", { name: "Places to go today" })
    .getByRole("link", { name: /^Dig sites Gathering [\d,]+$/u });
  const destination = "/en/everything?group=source#artifact_dig";
  await expect(link).toHaveAttribute("href", destination);
  const count = link.getByText(/^[\d,]+$/u);
  await expect(count).toBeVisible();
  const homeCount = await count.textContent();
  await (touch ? link.tap() : link.click());
  await expect(page).toHaveURL(new URL(destination, page.url()).href);
  return { destination, homeCount };
};

const findPlaceAndRow = (page: Page, homeCount: null | string) => {
  const placeId = new URL(page.url()).hash;
  const place = page.locator(placeId);
  // oxlint-disable-next-line playwright/no-raw-locators -- The Almanac and Museum rows share the same check button name.
  const row = place.locator('[data-ledger-fact="almanac/black_tablet"]');
  const checkItem = row.getByRole("button", { exact: true, name: "Check Black Tablet" });
  const uncheckItem = row.getByRole("button", {
    exact: true,
    name: "Uncheck Black Tablet",
  });
  const shelfCount = place.getByText(`${homeCount} to do`, { exact: true });
  return { checkItem, place, shelfCount, uncheckItem };
};

for (const { theme, touch, width } of [
  { theme: "light", touch: false, width: 1440 },
  { theme: "dark", touch: true, width: 820 },
  { theme: "dark", touch: true, width: 390 },
] as const) {
  test.describe(`Source ledger at ${width}px`, () => {
    test.use({ hasTouch: touch, isMobile: touch, viewport: { height: 900, width } });

    test("opens a place from Home and keeps the check and its undo in place", async ({ page }) => {
      await initializeApplication(page, theme, createStoredState());
      await gotoApplication(page, "/");

      const { destination, homeCount } = await openFirstPlaceFromHome(page, touch);

      const { checkItem, place, shelfCount, uncheckItem } = findPlaceAndRow(page, homeCount);

      await test.step("size the row for the pointer", async () => {
        await expect(shelfCount).toBeVisible();
        const rowHeight = await checkItem.evaluate(
          (button) => button.closest("[data-ledger-row]")?.getBoundingClientRect().height ?? 0,
        );
        if (touch) {
          expect(rowHeight).toBeGreaterThanOrEqual(44);
        } else {
          expect(rowHeight).toBeLessThan(44);
        }
      });

      await test.step("check the row & undo it", async () => {
        await (touch ? checkItem.tap() : checkItem.click());

        await expect(uncheckItem).toBeVisible();
        await expect(shelfCount).toBeVisible();
        if (!touch) {
          await expect(uncheckItem).toBeFocused();
        }
        // Scope to the toasts so the query does not inspect the ledger's buttons.
        const undo = page
          .getByRole("region", { name: /^Notifications/u })
          .getByRole("button", { exact: true, name: "Undo" });
        await (touch ? undo.tap() : undo.press("Enter"));
        await expect(checkItem).toBeVisible();
        if (!touch) {
          await expect(checkItem).toBeFocused();
        }
      });

      await test.step("fold & reopen the place", async () => {
        const placeHeading = place.getByRole("heading", { level: 3 });
        const disclosure = placeHeading.getByRole("button");
        await (touch ? disclosure.tap() : disclosure.click());
        await expect(disclosure).toHaveAttribute("aria-expanded", "false");
        await expect(checkItem).toBeHidden();
        await expect(page).toHaveURL(new URL(destination, page.url()).href);
        await (touch ? disclosure.tap() : disclosure.click());
        await expect(checkItem).toBeVisible();
      });

      await test.step("search from the open place", async () => {
        await openSearch(page, "Black Tablet");
        await expect(checkItem).toBeVisible();
        await closeSearch(page);
      });

      await test.step("filter out the place’s source type", async () => {
        await openVisibilityPanel(page);
        const filters = page.getByRole("dialog", { name: "Filters" });
        if (width < 701) {
          await filters.getByRole("button", { name: /^Source types/u }).click();
        }
        await filters.getByRole("switch", { exact: true, name: "Gathering" }).click();
        await page.keyboard.press("Escape");
        await expect(place).toBeHidden();
      });
    });
  });
}

const findLastFurnitureRow = async (page: Page) => {
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  const rows = furniture.getByRole("button", { name: /^Check (?!spoilered item)/u });
  const label = (await rows.last().getAttribute("aria-label")) ?? "";
  const distantRow = furniture.getByRole("button", { exact: true, name: label });
  const spriteMask = () =>
    distantRow.evaluate((button) =>
      button
        .closest("[data-ledger-row]")
        ?.querySelector<HTMLElement>("[data-sprite-treatment]")
        ?.style.getPropertyValue("--sprite-url"),
    );
  const fallbackMask = () =>
    distantRow.evaluate((button) => {
      const row = button.closest("[data-ledger-row]");
      if (!row) {
        return [];
      }
      return [
        ...row.querySelectorAll<HTMLElement>(
          '[data-sprite-treatment="todo"], [data-sprite-treatment="spoiler"]',
        ),
      ].map((treatment) => getComputedStyle(treatment, "::after").maskImage);
    });
  return { distantRow, fallbackMask, furniture, spriteMask };
};

const expectIndexAndClockInView = async (page: Page) => {
  const contents = page.getByRole("navigation", { name: "Page sections" });
  await expect(contents.getByRole("link", { exact: true, name: "Furniture" })).toHaveAttribute(
    "aria-current",
    "location",
  );
  const clock = page.getByRole("button", { name: /^Season & weather/u });
  await expect(clock).toBeInViewport();
  return { clock, contents };
};

test("keeps the tools and section index within reach in the middle of Furniture", async ({
  page,
}) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");

  const { distantRow, fallbackMask, furniture, spriteMask } = await findLastFurnitureRow(page);

  await test.step("load a distant row’s sprite as it nears the view", async () => {
    expect(await spriteMask()).toBe("");
    const fallbackMasks = await fallbackMask();
    expect(fallbackMasks.length).toBeGreaterThan(0);
    for (const mask of fallbackMasks) {
      expect(mask).toMatch(/linear-gradient/u);
      expect(mask).not.toBe("none");
      expect(mask).toMatch(/transparent|rgba?\([^)]*,\s*0(?:\.0*)?\)/iu);
    }
    await distantRow.scrollIntoViewIfNeeded();
    await expect.poll(spriteMask).toMatch(/^url\(/u);
  });

  const { clock, contents } = await expectIndexAndClockInView(page);

  await test.step("change the season", async () => {
    await clock.click();
    await page.getByRole("radio", { exact: true, name: "Winter" }).click();
    await page.keyboard.press("Escape");
  });

  await test.step("stack the notice above the section index & head", async () => {
    await expect(page.getByText("Your progress or the day changed.")).toBeInViewport();
    // The notice pushes the stuck heads & the rail down rather than covering them.
    const noticeBottom = await page
      .getByText("Your progress or the day changed.")
      .evaluate((text) => text.parentElement?.getBoundingClientRect().bottom ?? 0);
    await expect
      .poll(() => contents.evaluate((nav) => nav.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(noticeBottom);
    await expect
      .poll(() =>
        furniture.evaluate(
          (section) =>
            section.querySelector("[data-ledger-head]")?.getBoundingClientRect().top ?? 0,
        ),
      )
      .toBeGreaterThanOrEqual(noticeBottom - 1);
  });

  await test.step("refresh the shelves", async () => {
    await page.getByRole("button", { name: "Refresh shelves" }).press("Enter");
    await expect(page.getByText("Your progress or the day changed.")).toHaveCount(0);
    // The button leaves with the notice, so focus moves to the heading of the section in view.
    await expect(page.getByRole("heading", { exact: true, name: "Furniture" })).toBeFocused();
  });
});

test("a phone can fold and reopen a linked Almanac section", async ({ page }) => {
  await useSmallAlmanac(page);
  await page.setViewportSize({ height: 844, width: 390 });
  await initializeApplication(page, "dark", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  const disclosure = furniture.getByRole("button", { exact: true, name: "Furniture" });

  await test.step("fold & reopen Furniture", async () => {
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeHidden();
    await expect(page).toHaveURL(/#furniture$/u);
    await disclosure.click();
    await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  });
});

test("Back returns to the open Museum wing after a phone jump", async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await initializeApplication(page, "dark", createStoredState());
  await gotoApplication(page, "/museum");
  const archaeology = page.getByRole("region", { exact: true, name: "Archaeology" });
  const opener = archaeology.getByRole("button", { exact: true, name: "Archaeology" });

  await test.step("open Archaeology, then jump to Fish", async () => {
    await opener.click();
    await page.evaluate(() => {
      globalThis.scrollBy(0, 500);
    });
    await archaeology.getByRole("button", { exact: true, name: "Sections" }).click();
    await page
      .getByRole("navigation", { name: "Jump to a section" })
      .getByRole("link", { exact: true, name: "Fish" })
      .click();
    await expect(page).toHaveURL(/\/museum#fish$/u);
  });

  await page.goBack();

  await expect(page).toHaveURL(/\/museum$/u);
  await expect(opener).toHaveAttribute("aria-expanded", "true");
});

test("refreshing shelves with zero search matches returns focus to search", async ({ page }) => {
  await useSmallAlmanac(page);
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");

  await test.step("change the season", async () => {
    await page.getByRole("button", { name: /^Season & weather/u }).click();
    await page.getByRole("radio", { exact: true, name: "Winter" }).click();
    await page.keyboard.press("Escape");
  });

  const query = "zzzznomatchingledgeritem";
  await openSearch(page, query);
  const search = page.getByRole("textbox", { name: "Search items" });
  await expect(page.getByRole("heading", { exact: true, name: "Furniture" })).toBeHidden();

  await test.step("refresh the shelves", async () => {
    const refresh = page.getByRole("button", { name: "Refresh shelves" });
    await refresh.press("Enter");
    await expect(refresh).toHaveCount(0);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue(query);
  });
});

// Song Crystals, the last section, stay hidden until the vendors arrive.
const songCrystalsShown = () =>
  createStoredState({ progress: { questStates: { meet_the_new_vendors: "completed" } } });

const jumpToMaterialsTwice = async (page: Page) => {
  const contents = page.getByRole("navigation", { name: "Page sections" });
  const materials = contents.getByRole("link", { exact: true, name: "Materials" });
  await materials.click();
  await expect(page).toHaveURL(/#materials$/u);
  await expect(materials).toHaveAttribute("aria-current", "location");
  const materialsHeading = page.getByRole("heading", { exact: true, name: "Materials" });
  await expect(materialsHeading).toBeFocused();
  await materials.press("Enter");
  await expect(materialsHeading).toBeFocused();
  return contents;
};

test("a section jump and a repeated jump focus the heading", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");

  const contents = await jumpToMaterialsTwice(page);

  await test.step("jump to Artifacts", async () => {
    const link = contents.getByRole("link", { exact: true, name: "Artifacts" });
    await link.click();
    await expect(page).toHaveURL(/#artifacts$/u);
    await expect(link).toHaveAttribute("aria-current", "location");
    const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
    // Every artifact is gathered, so the column head names it but highlights nothing.
    await expect(artifacts.getByText("Gathering", { exact: true }).first()).toBeVisible();
    await expect(
      artifacts.getByRole("button", { exact: true, name: "Highlight rows from Gathering" }),
    ).toHaveCount(0);
  });
});

const scrollToFurnitureRow = async (page: Page) => {
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await scrollToSection(furniture);
  const row = furniture.getByRole("button", { exact: true, name: "Check Basic Doormat" });
  const position = () => row.evaluate((element) => element.getBoundingClientRect().top);
  await row.evaluate((element) => {
    element.scrollIntoView({ block: "center" });
  });
  const savedOffset = await position();
  return { position, row, savedOffset };
};

test("Back restores the Furniture row and its offset", async ({ page }) => {
  await useSmallAlmanac(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");

  const { position, row, savedOffset } = await scrollToFurnitureRow(page);

  await test.step("visit Home & go back", async () => {
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/en\/?$/u);
    await page.goBack();
  });

  await expect(row).toBeInViewport();
  await expect.poll(async () => Math.abs((await position()) - savedOffset)).toBeLessThan(8);
});

const findRowPastWindowStart = async (page: Page) => {
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await scrollToSection(furniture);
  await page.mouse.wheel(0, 7000);
  const previous = furniture.getByRole("button", { name: "Previous rows" }).first();
  await expect(previous).toBeAttached();
  const check = furniture.getByRole("button", { name: /^Check (?!spoilered item)/u }).nth(20);
  const row = furniture.getByRole("button", {
    exact: true,
    name: (await check.getAttribute("aria-label")) ?? "",
  });
  return { previous, row };
};

const noteRowOffset = async (page: Page, row: Locator) => {
  await row.evaluate((element) => {
    element.scrollIntoView({ block: "center" });
  });
  await settleLayout(page);
  const position = () => row.evaluate((element) => element.getBoundingClientRect().top);
  const savedOffset = await position();
  return { position, savedOffset };
};

const tabFromPagingControl = async (page: Page, previous: Locator) => {
  await previous.evaluate((button: HTMLElement) => {
    button.focus({ preventScroll: true });
  });
  await page.keyboard.press("Tab");
  await settleLayout(page);
  const focusedInView = await page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) {
      return false;
    }
    const { bottom, top } = focused.getBoundingClientRect();
    return bottom > 0 && top < globalThis.innerHeight;
  });
  return focusedInView;
};

test("Tab right after Back keeps the newly focused control in view", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");

  const { previous, row } = await findRowPastWindowStart(page);

  const { position, savedOffset } = await noteRowOffset(page, row);

  await test.step("visit Home & go back", async () => {
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/en\/?$/u);
    await page.goBack();
    await expect(row).toBeInViewport();
  });

  // The restore pins the row for a moment. Tab from above the window lands on its first row, which
  // sits off-screen, so the browser scrolls to it, and the pin mustn't scroll it back out.
  // Read the offset before Tab without polling, which could wait for the pin to expire.
  const restoredOffset = await position();

  const focusedInView = await tabFromPagingControl(page, previous);

  expect(Math.abs(restoredOffset - savedOffset)).toBeLessThan(8);
  expect(focusedInView).toBe(true);
});

test("Escape leaves an empty ledger search field", async ({ page }) => {
  await useSmallAlmanac(page);
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");
  const search = page.getByRole("textbox", { name: "Search items" });

  await test.step("clear a query", async () => {
    await search.fill("doormat");
    await search.press("Escape");
    // Clearing a query keeps the field focused, so the reader can type another.
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
  });

  await search.press("Escape");
  await settleLayout(page);
  await expect(search).not.toBeFocused();
});

const markFurnitureRow = async (page: Page) => {
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await scrollToSection(furniture);
  const row = furniture.getByRole("button", { exact: true, name: "Check Basic Doormat" });
  await row.evaluate((element) => {
    const ledgerRow = element.closest<HTMLElement>("[data-ledger-fact]");
    if (ledgerRow) {
      ledgerRow.dataset.searchRestoreProbe = "original";
    }
    element.scrollIntoView({ block: "center" });
  });
  const position = () => row.evaluate((element) => element.getBoundingClientRect().top);
  const top = await position();
  return { position, row, top };
};

test("clearing a zero-match search restores the same Furniture row element", async ({ page }) => {
  await useSmallAlmanac(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");
  // Cancel before the debounce commits. The next search starts from Furniture, not Artifacts.
  const search = page.getByRole("textbox", { name: "Search items" });
  await search.evaluate((input: HTMLInputElement) => {
    input.focus();
    input.value = "p";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });

  const { position, row, top } = await markFurnitureRow(page);

  await test.step("search for a missing item & clear it", async () => {
    await openSearch(page, "zzq-no-matching-furniture");
    await expect(page.getByRole("status").filter({ hasText: "No items found" })).toHaveCount(1);
    await closeSearch(page);
  });

  await test.step("find the same row in place", async () => {
    await expect.poll(async () => Math.abs((await position()) - top)).toBeLessThan(8);
    const elementIdentity = await row.evaluate(
      (element) => element.closest<HTMLElement>("[data-ledger-fact]")?.dataset.searchRestoreProbe,
    );
    expect(elementIdentity).toBe("original");
    await expect(search).toBeFocused();
  });
});

test("a fresh Song Crystals link stays aligned as rows mount", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", songCrystalsShown());
  await gotoApplication(page, "/almanac#song_crystal");
  const heading = page.getByRole("heading", { exact: true, name: "Song Crystals" });
  // Sections above the target mount no further rows, so nothing pushes the heading away.
  await settleLayout(page);
  await settleLayout(page);
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
});

test("the Almanac section head scrolls away in a short window", async ({ page }) => {
  await page.setViewportSize({ height: 450, width: 640 });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeAttached();
  await page.mouse.wheel(0, 800);
  await expect(
    furniture.getByRole("heading", { exact: true, name: "Furniture" }),
  ).not.toBeInViewport();
  await expect(page.getByRole("textbox", { name: "Search items" })).toBeInViewport();
});

test("a section's stuck head names the shelf scrolling under it", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  // oxlint-disable-next-line playwright/no-raw-locators -- the head is a layout box with no role
  const head = furniture.locator("[data-ledger-head]");
  await expect(head).toContainText("To do");
  // A closed fold names itself, so the head keeps the To do count while it passes under.
  const notNowFold = furniture.getByText("Not now", { exact: true });
  await notNowFold.evaluate((fold) => {
    fold.scrollIntoView({ block: "start" });
    globalThis.scrollBy(0, 40);
  });
  await expect(head).toContainText("To do");
  await expect(head).not.toContainText("Not now");

  await test.step("open Not now & scroll to its row", async () => {
    await notNowFold.click();
    const notNowRow = furniture
      .getByRole("group")
      .getByRole("button", { name: /^Check /u })
      .nth(5);
    await notNowRow.evaluate((row) => {
      row.scrollIntoView({ block: "center" });
    });
    await expect(head).toContainText("Not now");
  });
});

test("finished sections sit on the Completed shelf as one line each, and open in place", async ({
  page,
}) => {
  await useSmallAlmanac(page);
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: completedFixtureBugs } }),
  );
  await gotoApplication(page, "/almanac");
  // The page's running heads, over its To do & Completed shelves of sections.
  await expect(page.getByText("2 sections", { exact: true })).toBeVisible();
  await expect(page.getByText("1 section", { exact: true })).toBeVisible();

  await test.step("open & close the Bugs line", async () => {
    const bugs = page.getByRole("region", { exact: true, name: "Bugs" });
    const line = bugs.getByRole("button", { exact: true, name: "Bugs" });
    await expect(line).toHaveAttribute("aria-expanded", "false");
    // One line: no section-level Completed fold, so “Completed” isn't printed twice.
    await expect(bugs.getByText("Completed", { exact: true })).toBeHidden();
    await expect(bugs.getByRole("button", { name: /^Uncheck /u })).toHaveCount(0);

    await line.click();
    await expect(bugs.getByRole("button", { exact: true, name: "Uncheck Ant" })).toBeVisible();
    await bugs.getByRole("button", { exact: true, name: "Bugs" }).click();
    await expect(bugs.getByRole("button", { exact: true, name: "Bugs" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});

test("a search matching one closed shelf in a section prints one line that opens it", async ({
  page,
}) => {
  await useSmallAlmanac(page);
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: ["clay_amphora"] } }),
  );
  await gotoApplication(page, "/almanac");
  await openSearch(page, "Clay Amphora");
  const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
  const line = artifacts.getByRole("button", { exact: true, name: "Artifacts" });
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await expect(line).toContainText("Completed");
  await line.click();
  await expect(
    artifacts.getByRole("button", { exact: true, name: "Uncheck Clay Amphora" }),
  ).toBeVisible();
});

test.describe("Almanac on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } });

  test("a fresh visit opens on the section list, and a tap opens one in place", async ({
    page,
  }) => {
    await initializeApplication(page, "light", songCrystalsShown());
    await gotoApplication(page, "/almanac");
    const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
    const line = artifacts.getByRole("button", { exact: true, name: "Artifacts" });
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(
      page.getByRole("region", { exact: true, name: "Song Crystals" }).getByRole("button", {
        exact: true,
        name: "Song Crystals",
      }),
    ).toBeInViewport();

    await line.tap();
    await expect(artifacts.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
    await artifacts.getByRole("button", { exact: true, name: "Artifacts" }).tap();
    await expect(artifacts.getByRole("button", { name: /^Check /u }).first()).toBeHidden();
  });

  test("a link still goes straight to its section", async ({ page }) => {
    await initializeApplication(page, "light", createStoredState());
    await gotoApplication(page, "/almanac#furniture");
    const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
    await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeInViewport();
  });
});

test("the rail and the sticky head agree on the current section", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");
  const contents = page.getByRole("navigation", { name: "Page sections" });
  const blacksmithing = page.getByRole("region", { exact: true, name: "Blacksmithing" });
  await scrollToSection(blacksmithing);
  await expect(blacksmithing.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  // Blacksmithing's head sits above the old 30% reading line but hasn't reached the sticky line,
  // so Artifacts' head is the one still stuck at the top.
  await blacksmithing.evaluate((section) => {
    const header = document.querySelector<HTMLElement>("[data-page-header]");
    const target = (header?.offsetHeight ?? 0) + 150;
    globalThis.scrollBy(0, section.getBoundingClientRect().top - target);
  });
  await expect(contents.getByRole("link", { exact: true, name: "Artifacts" })).toHaveAttribute(
    "aria-current",
    "location",
  );
});

test("column heads stick below the section head's measured height at book widths", async ({
  page,
}) => {
  await page.setViewportSize({ height: 800, width: 1100 });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeAttached();
  await page.mouse.wheel(0, 1500);
  await expect
    .poll(() =>
      furniture.evaluate((section) => {
        const head = section.querySelector("[data-ledger-head]")?.getBoundingClientRect();
        const table = section.querySelector(".timetable")?.getBoundingClientRect();
        return head && table ? Math.round(table.top - head.bottom) : undefined;
      }),
    )
    .toBeGreaterThanOrEqual(0);
});

const locateBugsAndIndexes = (page: Page) => {
  const bugs = page.getByRole("region", { exact: true, name: "Bugs" });
  const bugsHead = bugs.getByRole("button", { exact: true, name: "Bugs" });
  const ant = bugs.getByRole("button", { exact: true, name: "Uncheck Ant" });
  const thumbIndex = page.getByRole("navigation", { name: "Thumb index" });
  const contents = page.getByRole("navigation", { name: "Page sections" });
  return { ant, bugs, bugsHead, contents, thumbIndex };
};

test("Back returns opened lines as they were left, and a fresh visit starts closed", async ({
  page,
}) => {
  await useSmallAlmanac(page);
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: completedFixtureBugs } }),
  );
  await gotoApplication(page, "/almanac");

  const { ant, bugs, bugsHead, contents, thumbIndex } = locateBugsAndIndexes(page);

  await test.step("open Bugs, then jump to Furniture", async () => {
    await bugsHead.click();
    await expect(ant).toBeVisible();
    // A hash link starts a new history entry; the opened line stays open across it.
    await contents.getByRole("link", { exact: true, name: "Furniture" }).click();
    await expect(page).toHaveURL(/#furniture$/u);
    await expect(bugsHead).toHaveAttribute("aria-expanded", "true");
  });

  await test.step("visit the Museum & go back", async () => {
    await thumbIndex.getByRole("link", { name: "Museum" }).click();
    await expect(page).toHaveURL(/\/museum/u);
    await page.goBack();
    await expect(bugsHead).toHaveAttribute("aria-expanded", "true");
  });

  await test.step("find Bugs still open", async () => {
    // The finished section's rows come back too, not a closed Completed fold. A wheel turn takes
    // over from Back's restore, which otherwise holds the Furniture row in place for a moment.
    await page.mouse.wheel(0, -1);
    await scrollToSection(bugs);
    await expect(ant).toBeVisible();
  });

  await test.step("start a fresh visit", async () => {
    await thumbIndex.getByRole("link", { name: "Museum" }).click();
    await expect(page).toHaveURL(/\/museum/u);
    await thumbIndex.getByRole("link", { name: "Almanac" }).click();
    await expect(page).toHaveURL(/\/almanac$/u);
    await expect(bugsHead).toHaveAttribute("aria-expanded", "false");
  });
});

test("Back keeps a linked section folded after the reader folds it", async ({ page }) => {
  await useSmallAlmanac(page);
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: completedFixtureBugs } }),
  );
  await gotoApplication(page, "/almanac#bugs");
  const bugs = page.getByRole("region", { exact: true, name: "Bugs" });
  const bugsHead = bugs.getByRole("button", { exact: true, name: "Bugs" });

  await test.step("fold Bugs", async () => {
    await expect(bugsHead).toHaveAttribute("aria-expanded", "true");
    await bugsHead.click();
    await expect(bugsHead).toHaveAttribute("aria-expanded", "false");
  });

  await test.step("visit the Museum & go back", async () => {
    const thumbIndex = page.getByRole("navigation", { name: "Thumb index" });
    await thumbIndex.getByRole("link", { name: "Museum" }).click();
    await expect(page).toHaveURL(/\/museum/u);
    await page.goBack();
  });

  await expect(page).toHaveURL(/#bugs$/u);
  await expect(bugsHead).toHaveAttribute("aria-expanded", "false");
});

/** A field guide fixture's checked Almanac items. */
const fixtureAlmanac = (preset: "day-one" | "late-game" | "mid-game"): string[] => {
  const fixtures = JSON.parse(
    readFileSync(
      new URL("../../scripts/fixtures/field-guide-progress.json", import.meta.url),
      "utf8",
    ),
  ) as Record<typeof preset, { progress: { almanac: string[] } }>;
  return fixtures[preset].progress.almanac;
};

const findShortVariant = async (furniture: Locator) => {
  // oxlint-disable-next-line playwright/no-raw-locators -- Variant geometry lives inside the item label.
  const variants = furniture.locator('[data-shelf="todo"] .item small');
  await expect(variants.first()).toBeAttached();
  const short = await variants.evaluateAll((elements) =>
    elements.findIndex((element) => {
      const nameLength = element.previousElementSibling?.textContent.length ?? 100;
      return nameLength + element.textContent.length < 20;
    }),
  );
  expect(short).toBeGreaterThanOrEqual(0);
  const variant = variants.nth(short);
  await variant.scrollIntoViewIfNeeded();
  return variant;
};

test("a short variant fits next to its name", async ({ page }) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: fixtureAlmanac("mid-game") } }),
  );
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });

  const variant = await findShortVariant(furniture);

  const geometry = await variant.evaluate(async (element) => {
    await document.fonts.ready;
    const name = element.previousElementSibling;
    const item = element.closest(".item");
    if (!name || !item) {
      throw new Error("Expected the variant next to its name");
    }
    const text = document.createRange();
    text.selectNodeContents(name);
    const nameRects = [...text.getClientRects()];
    const variantRect = element.getBoundingClientRect();
    return {
      available: item.getBoundingClientRect().width - 24,
      needed: nameRects.reduce((width, rect) => width + rect.width, 0) + variantRect.width + 8,
      offset: Math.abs(variantRect.top - (nameRects[0]?.top ?? -100)),
    };
  });
  expect(geometry.available).toBeGreaterThanOrEqual(geometry.needed);
  expect(geometry.offset).toBeLessThan(8);
});

test("a row whose source cells are blank still says where to get it", async ({ page }) => {
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: fixtureAlmanac("mid-game") } }),
  );
  await gotoApplication(page, "/almanac#furniture");

  await test.step("every Furniture row names a source", async () => {
    const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
    const blank = new Map<string, boolean>();
    await visitLedgerShelf(furniture, "todo", async (shelf) => {
      const rows = await shelf.evaluate((element) =>
        [...element.querySelectorAll<HTMLElement>("[data-ledger-row]")]
          .filter((row) =>
            [...row.querySelectorAll(".cell")].every(
              (cell) => !cell.textContent.trim() && !cell.querySelector("svg"),
            ),
          )
          .map(
            (row) =>
              [row.dataset.ledgerKey ?? "", Boolean(row.querySelector(".also, .where"))] as const,
          ),
      );
      for (const [key, hasSource] of rows) {
        blank.set(key, hasSource);
      }
    });
    expect(blank.size).toBeGreaterThan(0);
    expect([...blank.entries()].filter(([, hasSource]) => !hasSource)).toEqual([]);
  });

  await test.step("Clay Amphora lists its source", async () => {
    // A single source its cell already prints leaves nothing for the sheet, so the row doesn't open.
    const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
    await scrollToSection(artifacts);
    // oxlint-disable-next-line playwright/no-raw-locators -- rows are layout boxes keyed by fact
    const amphora = artifacts.locator('[data-ledger-fact="almanac/clay_amphora"]');
    await expect(amphora).toContainText("Dig up at an artifact dig site");
    await expect(amphora.getByRole("button", { exact: true, name: "Clay Amphora" })).toHaveCount(0);

    // The checkbox takes the page's 2 px focus ring.
    await amphora.getByRole("button", { name: "Check Clay Amphora" }).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect
      .poll(() =>
        amphora
          .getByRole("button", { name: "Check Clay Amphora" })
          .evaluate((button) => getComputedStyle(button).outlineWidth),
      )
      .toBe("2px");
  });
});

test.describe("Almanac rows on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } });

  test("rows name their first source, and spoilered rows gather at the shelf's foot", async ({
    page,
  }) => {
    await initializeApplication(
      page,
      "light",
      createStoredState({ progress: { almanac: fixtureAlmanac("day-one") } }),
    );
    await gotoApplication(page, "/almanac#artifacts");

    await test.step("name the first source", async () => {
      const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
      // oxlint-disable-next-line playwright/no-raw-locators -- rows are layout boxes keyed by fact
      const amphora = artifacts.locator('[data-ledger-fact="almanac/clay_amphora"]');
      await expect(amphora).toContainText("Dig up at an artifact dig site");
    });

    await gotoApplication(page, "/almanac#furniture");

    await test.step("gather spoilered rows at the foot", async () => {
      const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
      await furniture.getByText("Not now", { exact: true }).click();
      const visited = new Map<string, string>();
      await visitLedgerShelf(furniture, "notNow", async (shelf) => {
        const rows = await shelf.evaluate((element) =>
          [...element.querySelectorAll<HTMLElement>("[data-ledger-row]")].map(
            (row) =>
              [
                row.dataset.ledgerKey ?? "",
                row.querySelector(".spoiler-cover") ? "covered" : "plain",
              ] as const,
          ),
        );
        for (const [key, kind] of rows) {
          visited.set(key, kind);
        }
      });
      const order = [...visited.values()];
      expect(order).toContain("covered");
      expect(order).toContain("plain");
      expect(order.indexOf("covered")).toBeGreaterThan(order.lastIndexOf("plain"));
    });
  });
});
