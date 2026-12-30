import { existsSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";
import { devices } from "@playwright/test";

import { SATOSHI_PATH } from "../../scripts/playwright-satoshi.js";
import { expect, test } from "../browser/test.js";
import { accessibilityRoutes } from "./routes.js";
import {
  createStoredState,
  gotoRenderedApplication as gotoApplication,
  initializeApplication,
} from "./support/application-state.js";
import type { Box } from "./support/boxes.js";
import { pixels, requireBox, settledBox } from "./support/boxes.js";
import {
  collectVisibleElementBoxes,
  collectVisibleTargets,
  findOverflow,
  findTargetSizeViolations,
} from "./support/geometry.js";
import {
  openSearch,
  openSettingsCard,
  openShelf,
  openVisibilityPanel,
} from "./support/scenarios.js";
import { critical, criticalWhen } from "./support/tags.js";

// Geometry proves the production layout only with Satoshi's metrics. CI fetches the font
// (scripts/playwright-satoshi.ts); a local run without it measures fallback fonts.
test("measures layout with the production annotation font", async ({ page }) => {
  if (!existsSync(SATOSHI_PATH) && process.env.CI !== "true") {
    test.info().annotations.push({
      description: `Satoshi is missing at ${SATOSHI_PATH}; geometry measures fallback fonts.`,
      type: "warning",
    });
    test.skip(true, "Satoshi is not available locally");
  }
  await initializeApplication(page, "light");
  await gotoApplication(page, "/");
  const loaded = await page.evaluate(async () => {
    // An aborted font request rejects `load`; `check` then reports the failure.
    await document.fonts.load("1em Satoshi").catch(() => []);
    return document.fonts.check("1em Satoshi");
  });
  expect(loaded, "Satoshi failed to load; run pnpm exec tsx scripts/playwright-satoshi.ts").toBe(
    true,
  );
});

test.describe("320-pixel reflow", () => {
  test.use({ viewport: { height: 720, width: 320 } });

  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light");
  });

  for (const route of accessibilityRoutes) {
    test(
      `${route.path} has no horizontal overflow`,
      criticalWhen(route.path === "/"),
      async ({ page }) => {
        await gotoApplication(page, route.path);
        const violations = findOverflow(await collectVisibleElementBoxes(page), 320);
        expect(violations, JSON.stringify(violations, undefined, 2)).toEqual([]);
      },
    );
  }

  test("expanded controls and results reflow", critical, async ({ page }) => {
    await gotoApplication(page, "/");
    await openSearch(page, "turnip");
    expect(findOverflow(await collectVisibleElementBoxes(page), 320)).toEqual([]);
    await page.getByRole("button", { name: "Cancel" }).click();
    await gotoApplication(page, "/almanac");
    await openVisibilityPanel(page);
    expect(findOverflow(await collectVisibleElementBoxes(page), 320)).toEqual([]);

    await gotoApplication(page, "/data");
    await openSettingsCard(page, "Import from save file");
    expect(findOverflow(await collectVisibleElementBoxes(page), 320)).toEqual([]);
  });

  test("populated specialized records reflow without horizontal overflow", async ({ page }) => {
    await initializeApplication(
      page,
      "light",
      createStoredState({
        progress: {
          heartLevels: { adeline: 10 },
          mineFloor: 21,
          renown: 14,
          skillLevels: { mining: 22 },
          spells: [],
          villagerRelationships: { adeline: "romantic" },
        },
        showSpoilers: true,
      }),
    );

    for (const path of ["/villagers", "/skills", "/mines", "/renown", "/everything"]) {
      await gotoApplication(page, path);
      expect(findOverflow(await collectVisibleElementBoxes(page), 320), path).toEqual([]);
    }
  });

  test("category headings leave room for display-font descenders", async ({ page }) => {
    await gotoApplication(page, "/recipes");
    const metrics = await page.getByTestId("page-header-title").evaluate((heading) => {
      const style = getComputedStyle(heading);
      return { fontSize: style.fontSize, lineHeight: style.lineHeight };
    });

    expect(pixels(metrics.lineHeight)).toBeGreaterThan(pixels(metrics.fontSize));
  });
});
const verifyBackdropCoverage = async (page: Page) => {
  const backdrop = page.getByRole("button", { exact: true, name: "Close feedback" });
  await expect(backdrop).toBeVisible();
  const box = await requireBox(backdrop);
  const { height, width } = await page.evaluate(() => ({ height: innerHeight, width: innerWidth }));
  expect(box.x).toBeLessThanOrEqual(0);
  expect(box.x + box.width).toBeGreaterThanOrEqual(width);
  expect(box.y).toBeLessThanOrEqual(-height);
  expect(box.y + box.height).toBeGreaterThanOrEqual(2 * height);
};

const verifyBackdropAndFormClickTargets = async (dialog: Locator, trigger: Locator, page: Page) => {
  await dialog.getByRole("textbox", { name: "Message" }).click({ trial: true });
  await trigger.click({ trial: true });
  await page.mouse.click(1, 1);
  await expect(dialog).toBeHidden();
};

test("feedback backdrop covers overscroll while the form and toolbar receive clicks", async ({
  page,
}) => {
  await initializeApplication(page, "light");
  await gotoApplication(page, "/");
  const trigger = page.getByRole("button", { exact: true, name: "Send feedback" });
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await verifyBackdropCoverage(page);
  await verifyBackdropAndFormClickTargets(dialog, trigger, page);
});
const openPreviewAttachmentRow = async (page: Page) => {
  await page.getByRole("button", { exact: true, name: "Send feedback" }).click();
  const form = page.getByRole("dialog", { name: "Send feedback" });
  await form.getByRole("button", { name: "Peek at my progress" }).click();
  const preview = page.getByRole("dialog", { name: "Your progress" });
  const attachment = preview.locator(".preview-sheet__attach");
  const checkbox = attachment.getByRole("checkbox", { name: "Attach progress" });
  const row = await settledBox(attachment);
  const x = row.x + row.width / 2;
  return { checkbox, row, x };
};

const toggleAttachmentAtRowEdges = async ({
  row,
  checkbox,
  page,
  x,
}: {
  checkbox: Locator;
  page: Page;
  row: Box;
  x: number;
}) => {
  // The sheet is tilted. Keep each point inside the row's rotated edge and outside the label text.
  for (const y of [row.y + 4, row.y + row.height - 4]) {
    await expect(checkbox).not.toBeChecked();
    await page.mouse.click(x, y);
    await expect(checkbox).toBeChecked();
    await page.mouse.click(x, y);
    await expect(checkbox).not.toBeChecked();
  }
};

test("feedback preview attachment toggles across its whole footer row", async ({ page }) => {
  await initializeApplication(page, "light");
  await page.setViewportSize({ height: 844, width: 390 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoApplication(page, "/");
  const { checkbox, row, x } = await openPreviewAttachmentRow(page);

  expect(row.height).toBeGreaterThanOrEqual(44);
  await toggleAttachmentAtRowEdges({ checkbox, page, row, x });
});

test("feedback extras info button keeps its own tap area above the first row", async ({ page }) => {
  await initializeApplication(page, "light");
  await page.setViewportSize({ height: 844, width: 390 });
  // The panel flies in, so measure it only once it has settled.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoApplication(page, "/");
  await page.getByRole("button", { exact: true, name: "Send feedback" }).click();
  const info = page
    .getByRole("dialog", { name: "Send feedback" })
    .getByRole("button", { name: "What the extras send" });
  const box = await requireBox(info);
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"),
    { x: box.x + box.width / 2, y: box.y + box.height - 1 },
  );
  expect(hit).toBe("What the extras send");
});
const verifyMineFloorReadoutAcrossWidths = async (page: Page, record: Locator) => {
  for (const width of [360, 390, 450, 1280]) {
    await page.setViewportSize({ height: 800, width });
    await record.scrollIntoViewIfNeeded();
    const decrement = await requireBox(record.getByRole("button").first());
    const increment = await requireBox(record.getByRole("button").last());
    for (const part of await record.locator(".floor-readout > *").all()) {
      const box = await requireBox(part);
      expect(box.x, `readout start at ${width}px`).toBeGreaterThanOrEqual(
        decrement.x + decrement.width,
      );
      expect(box.x + box.width, `readout end at ${width}px`).toBeLessThanOrEqual(increment.x);
    }
  }
};

const verifyFinePointerRowSizes = async (page: Page) => {
  const row = page.locator("[data-tracker-row]").first();
  const responsiveSizes = await row.evaluate((element) => {
    const styles = getComputedStyle(element);
    return {
      row: styles.getPropertyValue("--tracker-row-min-size"),
      sprite: styles.getPropertyValue("--tracker-sprite-size"),
      target: styles.getPropertyValue("--tracker-target-size"),
    };
  });
  expect(responsiveSizes).toEqual({ row: "40px", sprite: "36px", target: "32px" });
  return row;
};

test.describe("interactive target geometry", () => {
  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light");
  });

  test(
    "visible home controls meet the 24-pixel size-or-spacing rule",
    critical,
    async ({ page }) => {
      await gotoApplication(page, "/");
      const violations = findTargetSizeViolations(await collectVisibleTargets(page));
      expect(violations, JSON.stringify(violations, undefined, 2)).toEqual([]);
    },
  );

  test("home category ribbons stay inside the viewport at 320 pixels", async ({ page }) => {
    await page.setViewportSize({ height: 720, width: 320 });
    await gotoApplication(page, "/");
    await expect(page.locator("[data-category-ribbon]").first()).toBeVisible();
    expect(findOverflow(await collectVisibleElementBoxes(page), 320)).toEqual([]);
  });

  test("compact mine floor controls keep the readout between their buttons", async ({ page }) => {
    await gotoApplication(page, "/everything");
    const record = page.locator("[data-mine-floor-record][data-compact='true']");
    await verifyMineFloorReadoutAcrossWidths(page, record);
  });

  test("fine-pointer tracker controls retain compact accessible targets", async ({ page }) => {
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    expect(
      await page.evaluate(() => matchMedia("(pointer: fine) and (hover: hover)").matches),
    ).toBe(true);
    const row = await verifyFinePointerRowSizes(page);

    const control = row.getByRole("button", { name: /^Check /u });
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width).toBe(32);
    expect(box?.height).toBe(32);
  });
});
const measureClosedSourceControl = async (
  row: Locator,
  nextRow: Locator,
  sourceButton: Locator,
) => {
  await expect(row).toBeVisible();
  await expect(nextRow).toBeVisible();
  const before = await requireBox(sourceButton);
  expect(before.width).toBeGreaterThanOrEqual(32);
  expect(before.height).toBeGreaterThanOrEqual(32);
  return before;
};

const verifyClosedPaperHitTargetAndBorders = async ({
  sourceButton,
  whitePaper,
  nextWhitePaper,
  sourcePaper,
  diagonal,
}: {
  diagonal: Locator;
  nextWhitePaper: Locator;
  sourceButton: Locator;
  sourcePaper: Locator;
  whitePaper: Locator;
}) => {
  const hitTargetIsControl = await sourceButton.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const points = [
      [box.left + 2, box.top + 2],
      [box.right - 2, box.top + 2],
      [box.left + 2, box.bottom - 2],
      [box.right - 2, box.bottom - 2],
    ];
    return points.every(([x, y]) => document.elementFromPoint(x, y)?.closest("button") === button);
  });
  expect(hitTargetIsControl).toBe(true);

  expect(await whitePaper.evaluate((element) => getComputedStyle(element).borderBottomWidth)).toBe(
    "1px",
  );
  expect(await nextWhitePaper.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe(
    "0px",
  );
  expect(await sourcePaper.evaluate((element) => getComputedStyle(element).borderBottomWidth)).toBe(
    "1px",
  );
  expect(await diagonal.evaluate((element) => getComputedStyle(element).strokeWidth)).toBe("1px");
};

const openSourceAndMeasureControl = async (sourceButton: Locator, row: Locator, before: Box) => {
  await sourceButton.click();
  await expect(row).toHaveAttribute("data-source-state", "open");
  await expect(row.getByTestId("source-card")).toBeVisible();
  const after = await settledBox(sourceButton);
  expect(Math.abs(after.x + after.width - (before.x + before.width))).toBeLessThanOrEqual(0.5);
  expect(after.y).toBeGreaterThan(before.y);
};

const verifyStationaryControl = async ({
  row,
  before,
  whitePaper,
  nextWhitePaper,
}: {
  before: Box;
  nextWhitePaper: Locator;
  row: Locator;
  whitePaper: Locator;
}) => {
  const stationaryControl = row.locator("[data-source-paper-stationary-control]");
  const stationary = await settledBox(stationaryControl);
  expect(Math.abs(stationary.x - before.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(stationary.y - before.y)).toBeLessThanOrEqual(0.5);
  expect(await whitePaper.evaluate((element) => getComputedStyle(element).borderBottomWidth)).toBe(
    "1px",
  );
  expect(await nextWhitePaper.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe(
    "1px",
  );
  return stationaryControl;
};

const verifySourcePaperGap = async (row: Locator) => {
  const gap = await row.evaluate((element) => {
    const source = element.querySelector<HTMLElement>("[data-source-paper]");
    const next = element.nextElementSibling?.querySelector<HTMLElement>(
      '[data-testid="tracker-paper-surface"]',
    );
    if (!source || !next) {
      return;
    }
    return next.getBoundingClientRect().top - source.getBoundingClientRect().bottom;
  });
  if (gap === undefined) {
    throw new Error("Expected the open source paper and a following row");
  }
  expect(Math.abs(gap - 6)).toBeLessThanOrEqual(0.5);
};

const closeSourceWithStationaryControl = async ({
  stationaryControl,
  row,
  sourceButton,
  before,
}: {
  before: Box;
  row: Locator;
  sourceButton: Locator;
  stationaryControl: Locator;
}) => {
  await stationaryControl.click({ position: { x: 2, y: 2 } });
  await expect(row).toHaveAttribute("data-source-state", "closed");
  const closedAgain = await settledBox(sourceButton);
  expect(Math.abs(closedAgain.y - before.y)).toBeLessThanOrEqual(0.5);
};
const locateSourcePaperParts = (page: Page) => {
  const row = page
    .locator("[data-tracker-row]")
    .filter({ has: page.locator('button[aria-controls^="sources-"]') })
    .first();
  const nextRow = row.locator("xpath=following-sibling::*[@data-tracker-row][1]");
  const sourceButton = row.locator("button[aria-controls]");
  const sourcePaper = row.locator("[data-source-paper]");
  const whitePaper = row.getByTestId("tracker-paper-surface");
  const nextWhitePaper = nextRow.getByTestId("tracker-paper-surface");
  const diagonal = row.locator("[data-tracker-paper-diagonal] path");
  return { diagonal, nextRow, nextWhitePaper, row, sourceButton, sourcePaper, whitePaper };
};

test.describe("tracker paper geometry", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await initializeApplication(page, "light");
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
  });

  test(
    "source control and paper borders preserve the two-sheet geometry",
    critical,
    async ({ page }) => {
      const { row, nextRow, sourceButton, sourcePaper, whitePaper, nextWhitePaper, diagonal } =
        locateSourcePaperParts(page);
      const before = await measureClosedSourceControl(row, nextRow, sourceButton);
      await verifyClosedPaperHitTargetAndBorders({
        diagonal,
        nextWhitePaper,
        sourceButton,
        sourcePaper,
        whitePaper,
      });
      await openSourceAndMeasureControl(sourceButton, row, before);
      const stationaryControl = await verifyStationaryControl({
        before,
        nextWhitePaper,
        row,
        whitePaper,
      });
      await verifySourcePaperGap(row);
      await closeSourceWithStationaryControl({ before, row, sourceButton, stationaryControl });
    },
  );
});
const verifyCoarsePointerMedia = async (page: Page) => {
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);
  expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
};

const findCoarsePointerTrackerControls = async (page: Page) => {
  const row = page
    .locator("[data-tracker-row]")
    .filter({ has: page.locator('button[aria-controls^="sources-"]') })
    .first();
  const checkbox = row.getByRole("button", { name: /^Check /u });
  const sourceButton = row.locator("button[aria-controls]");
  for (const control of [checkbox, sourceButton]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  return { row, sourceButton };
};

const findSingleLineSpoiler = async (page: Page) => {
  // Long names wrap at 320 pixels; measure a cover that fits on one line.
  const singleLineIndex = await page
    .getByTestId("spoiler-cover-mask")
    .evaluateAll((masks) => masks.findIndex((mask) => mask.getBoundingClientRect().height <= 24));
  expect(singleLineIndex).toBeGreaterThanOrEqual(0);
  const spoiler = page.getByRole("button", { name: "Reveal spoiler" }).nth(singleLineIndex);
  const rowIndex = await spoiler.evaluate((element) => {
    const rows = [...document.querySelectorAll("[data-tracker-row]")];
    return rows.findIndex((candidate) => candidate.contains(element));
  });
  const row = page.locator("[data-tracker-row]").nth(rowIndex);
  return { row, spoiler };
};

const measureSpoilerCoverAndTarget = async (spoiler: Locator, row: Locator) => {
  await spoiler.scrollIntoViewIfNeeded();
  const rowBefore = await requireBox(row);
  const button = await requireBox(spoiler);
  const cover = await requireBox(spoiler.getByTestId("spoiler-cover-mask"));
  expect(button.height).toBeGreaterThanOrEqual(44);
  expect(cover.height).toBeLessThanOrEqual(24);
  expect(rowBefore.height).toBeLessThan(60);
  return { cover, rowBefore };
};

const verifyVillagerTargetsAndAlphabetPosition = async (page: Page) => {
  for (const control of await page
    .locator(
      "#villager-adeline [data-stepper-button], #villager-adeline [data-relationship-action]",
    )
    .all()) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }

  const index = page.getByRole("navigation", { name: "Villager alphabet" });
  const beforeScroll = await requireBox(index);
  const roster = await requireBox(page.getByTestId("villager-roster"));
  const whitespaceCenter = (roster.x + roster.width + 320) / 2;
  expect(Math.abs(beforeScroll.x + beforeScroll.width / 2 - whitespaceCenter)).toBe(0);
  return { beforeScroll, index };
};

const verifyAlphabetStaysFixed = async (index: Locator, page: Page, beforeScroll: Box) => {
  const indexGeometry = await index.evaluate((element) => {
    const style = getComputedStyle(element);
    const buttons = [...element.querySelectorAll("button")];
    return {
      buttonHeights: buttons.map((button) => button.getBoundingClientRect().height),
      clientHeight: element.clientHeight,
      overflowY: style.overflowY,
      position: style.position,
      scrollHeight: element.scrollHeight,
    };
  });
  expect(indexGeometry.position).toBe("fixed");
  expect(indexGeometry.overflowY).not.toMatch(/auto|scroll/u);
  expect(indexGeometry.scrollHeight).toBe(indexGeometry.clientHeight);
  expect(Math.max(...indexGeometry.buttonHeights)).toBeLessThanOrEqual(24);

  await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
  });
  const afterScroll = await settledBox(index);
  expect(Math.abs(afterScroll.y - beforeScroll.y)).toBeLessThanOrEqual(0.5);
  expect(afterScroll.y).toBeGreaterThanOrEqual(62);
  expect(afterScroll.y + afterScroll.height).toBeLessThanOrEqual(652);
};

const verifyCoarseSkillTargets = async (page: Page) => {
  await gotoApplication(page, "/skills");
  for (const control of await page.locator("[data-skill-record] button").first().all()) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
};

const verifyCoarseMineTargets = async (page: Page) => {
  await gotoApplication(page, "/mines");
  for (const control of await page
    .locator("[data-mine-floor-record] button, [data-mine-floor-record] input")
    .all()) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
};

const verifyCoarseRenownTargets = async (page: Page) => {
  await gotoApplication(page, "/renown");
  for (const control of await page
    .locator("[data-renown-current] button, [data-renown-current] input")
    .all()) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
};
const revealSpoilerOutsideItsTextCover = async ({
  page,
  cover,
  row,
  rowBefore,
}: {
  cover: Box;
  page: Page;
  row: Locator;
  rowBefore: Box;
}) => {
  await page.mouse.click(cover.x + 8, cover.y - 6);
  await expect(row.getByRole("button", { name: "Reveal spoiler" })).toHaveCount(0);
  const rowAfter = await settledBox(row);
  expect(Math.abs(rowAfter.height - rowBefore.height)).toBeLessThanOrEqual(0.5);
};

test.describe("tracker paper touch geometry", () => {
  test.use({
    deviceScaleFactor: devices["iPhone 13"].deviceScaleFactor,
    hasTouch: devices["iPhone 13"].hasTouch,
    isMobile: devices["iPhone 13"].isMobile,
    userAgent: devices["iPhone 13"].userAgent,
    viewport: { height: 720, width: 320 },
  });

  test("coarse-pointer targets and expanded sources fit at 320 pixels", async ({ page }) => {
    await initializeApplication(page, "light");
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    await verifyCoarsePointerMedia(page);
    const { row, sourceButton } = await findCoarsePointerTrackerControls(page);

    await sourceButton.click();
    await expect(row).toHaveAttribute("data-source-state", "open");
    expect(findOverflow(await collectVisibleElementBoxes(page), 320)).toEqual([]);
  });

  test("spoiler covers stay text-height while their targets reach 44 pixels", async ({ page }) => {
    await initializeApplication(page, "light", createStoredState());
    await gotoApplication(page, "/almanac");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    await openShelf(page, "Not now");

    await expect(page.getByRole("button", { name: "Reveal spoiler" }).first()).toBeVisible();
    const { spoiler, row } = await findSingleLineSpoiler(page);
    const { rowBefore, cover } = await measureSpoilerCoverAndTarget(spoiler, row);
    await revealSpoilerOutsideItsTextCover({ cover, page, row, rowBefore });
  });

  test("specialized record controls retain 44-pixel coarse targets", async ({ page }) => {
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
    const { index, beforeScroll } = await verifyVillagerTargetsAndAlphabetPosition(page);
    await verifyAlphabetStaysFixed(index, page, beforeScroll);
    await verifyCoarseSkillTargets(page);
    await verifyCoarseMineTargets(page);
    await verifyCoarseRenownTargets(page);
  });
});

test.describe("landscape phone width", () => {
  const landscape = devices["iPhone 13 landscape"];
  test.use({
    deviceScaleFactor: landscape.deviceScaleFactor,
    hasTouch: landscape.hasTouch,
    isMobile: landscape.isMobile,
    userAgent: landscape.userAgent,
    viewport: { height: 390, width: 844 },
  });

  test.beforeEach(async ({ page }) => {
    await initializeApplication(page, "light");
  });

  for (const path of ["/", "/villagers"]) {
    test(`${path} spans the full width without overflow`, async ({ page }) => {
      await gotoApplication(page, path);
      const main = await requireBox(page.locator("#main-content"));
      expect(main.x).toBe(0);
      expect(main.width).toBe(844);
      expect(findOverflow(await collectVisibleElementBoxes(page), 844)).toEqual([]);
    });
  }

  test("the villager index stays in the full-width roster's margin", async ({ page }) => {
    await gotoApplication(page, "/villagers");
    const index = await requireBox(page.getByRole("navigation", { name: "Villager alphabet" }));
    const roster = await requireBox(page.getByTestId("villager-roster"));
    const whitespaceCenter = (roster.x + roster.width + 844) / 2;
    expect(Math.abs(index.x + index.width / 2 - whitespaceCenter)).toBeLessThanOrEqual(0.5);
  });

  test("a desktop window keeps the narrow column", async ({ page }) => {
    await page.setViewportSize({ height: 800, width: 1280 });
    await gotoApplication(page, "/");
    const main = await requireBox(page.locator("#main-content"));
    expect(main.width).toBe(512);
  });
});
