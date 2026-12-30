import { devices, webkit } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoApplication,
  initializeApplication,
  waitForRendering,
} from "./support/application-state.js";
import { analyzeAccessibility } from "./support/axe.js";
import { closeSearch, openSearch, scrollToSection, settleLayout } from "./support/scenarios.js";

/*
 * The ledgers mount rows near the screen, not all at once (#714). Mounting every row made axe,
 * Playwright, & screen readers walk the whole ledger, which stalled the accessibility CI (#708).
 * These budgets fail a change that mounts far more of a ledger again, at CI's 4× CPU throttling,
 * before it shows up as unrelated timeouts.
 */
const CPU_THROTTLE = 4;

interface Budget {
  /** Elements in the whole document, once the first screen's rows have mounted. */
  elements: number;
  /** Time from navigation to the first row's checkbox showing, in milliseconds. */
  interactiveMs: number;
  /** Ledger rows mounted. */
  rows: number;
  /** One axe scan of the visible Artifacts ledger, in milliseconds. */
  scanMs: number;
}

const timeFirstUsableRow = async (page: Page) => {
  const started = Date.now();
  await gotoApplication(page, "/almanac");
  const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
  await expect(artifacts.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  const interactiveMs = Date.now() - started;
  return interactiveMs;
};

const timeAlmanacScan = async (page: Page) => {
  const scanStarted = Date.now();
  await analyzeAccessibility(page, {
    include: "#artifacts",
    route: "/almanac",
    state: "budget",
    theme: "light",
  });
  const scanMs = Date.now() - scanStarted;
  return scanMs;
};

const measureAlmanac = async (page: Page): Promise<Budget> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  await initializeApplication(page, "light", createStoredState());

  const interactiveMs = await timeFirstUsableRow(page);

  await waitForRendering(page);
  await settleLayout(page);
  const { elements, rows } = await page.evaluate(() => ({
    elements: document.querySelectorAll("*").length,
    rows: document.querySelectorAll("[data-ledger-fact]").length,
  }));

  const scanMs = await timeAlmanacScan(page);

  return { elements, interactiveMs, rows, scanMs };
};

test("the Almanac stays within its budget at 4× CPU throttling", async ({ page }) => {
  const measured = await measureAlmanac(page);
  test.info().annotations.push({ description: JSON.stringify(measured), type: "budget" });
  // The local 4× run measured 1,574 elements, 24 rows, 0.90 s to interaction, & 0.95 s for axe.
  // Mounting every row measured 35,407 elements & 1,879 rows at the same viewport size.
  // The 2,500-element cap leaves headroom while staying over 10× below the old count.
  expect(measured.rows).toBeLessThanOrEqual(200);
  expect(measured.elements).toBeLessThanOrEqual(2500);
  expect(measured.interactiveMs).toBeLessThanOrEqual(10_000);
  expect(measured.scanMs).toBeLessThanOrEqual(10_000);
});

const startWithFurnitureFolded = async (page: Page) => {
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  const fold = furniture.getByRole("button", { exact: true, name: "Furniture" });
  const doormat = furniture.getByRole("button", { exact: true, name: "Check Basic Doormat" });
  const mountedRows = () =>
    furniture.evaluate((section) => section.querySelectorAll("[data-ledger-fact]").length);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(await mountedRows()).toBe(0);
  return { doormat, fold, mountedRows };
};

test("Almanac search finds an unmounted Furniture row at 4× CPU throttling", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  await page.setViewportSize({ height: 844, width: 390 });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");

  const { doormat, fold, mountedRows } = await startWithFurnitureFolded(page);

  await test.step("find the unmounted row", async () => {
    const started = Date.now();
    await openSearch(page, "Basic Doormat");
    await expect(doormat).toBeVisible();
    expect(Date.now() - started).toBeLessThanOrEqual(5000);
  });

  await closeSearch(page);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(await mountedRows()).toBe(0);
});

const timeFirstUsablePlace = async (page: Page) => {
  const started = Date.now();
  await gotoApplication(page, "/everything?group=source");
  // oxlint-disable-next-line playwright/no-raw-locators -- Place boxes distinguish these disclosures from the group heads.
  const places = page.locator("[data-source-section]");
  const disclosure = places.getByRole("button", { expanded: false }).first();
  await expect(disclosure).toBeVisible();
  const interactiveMs = Date.now() - started;
  return { disclosure, interactiveMs };
};

const countUnopenedElements = async (page: Page) => {
  await settleLayout(page);
  const elements = await page.evaluate(() => document.querySelectorAll("*").length);
  expect(elements).toBeLessThan(5000);
  // oxlint-disable-next-line playwright/no-raw-locators -- Count row boxes across the page.
  const rows = page.locator("[data-ledger-fact]");
  await expect(rows).toHaveCount(0);
  return { elements, rows };
};

const timeEverythingScan = async (page: Page) => {
  const scanStarted = Date.now();
  await analyzeAccessibility(page, {
    route: "/everything",
    state: "source-budget",
    theme: "light",
  });
  const scanMs = Date.now() - scanStarted;
  return scanMs;
};

test("the source ledger stays within its budget at 4× CPU throttling", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  await initializeApplication(page, "light", createStoredState());

  const { disclosure, interactiveMs } = await timeFirstUsablePlace(page);

  const { elements, rows } = await countUnopenedElements(page);

  const scanMs = await timeEverythingScan(page);

  await test.step("record & check the timings", () => {
    test.info().annotations.push({
      description: JSON.stringify({ elements, interactiveMs, scanMs }),
      type: "budget",
    });
    expect(interactiveMs).toBeLessThanOrEqual(10_000);
    expect(scanMs).toBeLessThanOrEqual(10_000);
  });

  await disclosure.click();
  await expect.poll(() => rows.count()).toBeGreaterThan(0);
});

test("a broad source search keeps the row budget", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/everything?group=source");
  await openSearch(page, "a");
  await expect
    .poll(() => page.evaluate(() => document.querySelectorAll("[data-ledger-fact]").length))
    .toBeGreaterThan(0);
  await settleLayout(page);
  const rows = await page.evaluate(() => document.querySelectorAll("[data-ledger-fact]").length);
  expect(rows).toBeLessThanOrEqual(200);
});

const openPlace = async (page: Page) => {
  // oxlint-disable-next-line playwright/no-raw-locators -- The place box outlives its heading.
  const place = page.locator("#store-balor");
  await expect(place).toBeVisible();
  await place.evaluate((element) => {
    element.scrollIntoView({ behavior: "instant", block: "start" });
  });
  // oxlint-disable-next-line playwright/no-raw-locators -- Wait for the search result to mount.
  await expect(place.locator("[data-ledger-fact]").first()).toBeAttached();
  return place;
};

const expectHeightKeptOffScreen = async (page: Page, place: Locator) => {
  const placeHeight = () => place.evaluate((element) => element.getBoundingClientRect().height);
  const expandedHeight = await placeHeight();
  expect(expandedHeight).toBeGreaterThan(500);

  await page.evaluate(() => {
    window.scrollTo({ behavior: "instant", top: document.documentElement.scrollHeight });
  });
  await expect(place.getByRole("heading")).toHaveCount(0);
  expect(await placeHeight()).toBeCloseTo(expandedHeight, 0);
  return placeHeight;
};

test("resizing discards a source place height measured at the old width", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/everything?group=source");
  await openSearch(page, "a");

  const place = await openPlace(page);

  const placeHeight = await expectHeightKeptOffScreen(page, place);

  await page.setViewportSize({ height: 844, width: 390 });
  await expect(place.getByRole("heading")).toHaveCount(0);
  await expect.poll(placeHeight).toBeLessThan(100);
});

const startWithPlaceUnmounted = async (page: Page) => {
  // oxlint-disable-next-line playwright/no-raw-locators -- Target the place's persistent fragment.
  const place = page.locator("#artifact_dig");
  const disclosure = place.getByRole("button", {
    exact: true,
    name: "Dig up at an artifact dig site",
  });
  await expect(place).toBeAttached();
  await expect(disclosure).toHaveCount(0);
  return { disclosure, place };
};

const openPlaceByHand = async ({
  disclosure,
  page,
  place,
  source,
}: {
  disclosure: Locator;
  page: Page;
  place: Locator;
  source: string;
}) => {
  // Revisit without a fragment so Back must restore the open row from the reading position.
  await gotoApplication(page, source);
  await place.evaluate((element) => {
    element.scrollIntoView({ behavior: "instant", block: "start" });
  });
  await disclosure.click();
  // oxlint-disable-next-line playwright/no-raw-locators -- Distinguish the Almanac row from the Museum row.
  const row = place.locator('[data-ledger-fact="almanac/black_tablet"]').getByRole("button", {
    exact: true,
    name: "Check Black Tablet",
  });
  await row.evaluate((button) => {
    button.scrollIntoView({ behavior: "instant", block: "center" });
  });
  await expect(row).toBeInViewport();
  return row;
};

test("a distant place opens from its fragment & Back restores its row", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState());
  const source = "/everything?group=source";
  await gotoApplication(page, source);

  const { disclosure, place } = await startWithPlaceUnmounted(page);

  await test.step("open the place from its fragment", async () => {
    await gotoApplication(page, `${source}#artifact_dig`);
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(disclosure).toBeInViewport();
  });

  const row = await openPlaceByHand({ disclosure, page, place, source });

  await test.step("visit Home & go back", async () => {
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL(/\/en\/?$/u);
    await page.goBack();
    await expect(row).toBeInViewport();
  });
});

test("jumping into Furniture mounts rows near the landing point", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  const rows = furniture.getByRole("button", { name: /^Check (?!spoilered item)/u });
  const first = (await rows.first().getAttribute("aria-label")) ?? "";
  expect(first).toMatch(/^Check /u);
  await furniture.evaluate((section) => {
    const shelf = section.querySelector('[data-shelf="todo"]');
    if (!shelf) {
      throw new Error("Furniture To do shelf is missing.");
    }
    const { height, top } = shelf.getBoundingClientRect();
    globalThis.scrollBy({ behavior: "instant", top: top + height * 0.7 });
  });
  await expect
    .poll(() =>
      furniture.evaluate((section) =>
        [...section.querySelectorAll("[data-ledger-row]")].some((row) => {
          const { bottom, top } = row.getBoundingClientRect();
          return bottom > 150 && top < globalThis.innerHeight;
        }),
      ),
    )
    .toBe(true);
  await expect(furniture.getByRole("button", { exact: true, name: first })).toHaveCount(0);
  expect(await rows.count()).toBeLessThanOrEqual(100);
});

test("a focused row stays mounted when the window scrolls past it", async ({ page }) => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  const first = furniture.getByRole("button", { name: /^Check (?!spoilered item)/u }).first();
  await expect(first).toBeVisible();
  await first.focus();
  const label = (await first.getAttribute("aria-label")) ?? "";
  await furniture.evaluate((section) => {
    const shelf = section.querySelector('[data-shelf="todo"]');
    if (!shelf) {
      throw new Error("Furniture To do shelf is missing.");
    }
    const { height, top } = shelf.getBoundingClientRect();
    globalThis.scrollBy({ behavior: "instant", top: top + height * 0.7 });
  });
  // The window moves away from the first rows once it measures the new scroll position.
  await expect
    .poll(() =>
      furniture.evaluate(
        (section) => section.querySelector("[data-rows-before]")?.getAttribute("style") ?? "",
      ),
    )
    .not.toMatch(/--unmounted:\s*0\b/u);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "")).toBe(
    label,
  );
});

/** Scroll once, and return how far the row in the middle of the screen drifted from its place. */
const scrollDrift = async (furniture: Locator, distance: number): Promise<number> => {
  const before = await furniture.evaluate((section, top) => {
    const row = [...section.querySelectorAll<HTMLElement>("[data-ledger-key]")].find(
      (candidate) => {
        const box = candidate.getBoundingClientRect();
        return box.top <= globalThis.innerHeight / 2 && box.bottom > globalThis.innerHeight / 2;
      },
    );
    if (!row) {
      throw new Error("No Furniture row at mid-viewport.");
    }
    const expected = row.getBoundingClientRect().top - top;
    globalThis.scrollBy({ behavior: "instant", top });
    return { expected, key: row.dataset.ledgerKey ?? "" };
  }, distance);
  // The window measures on the next frame, and its rows lay out on the one after.
  await settleLayout(furniture.page());
  await settleLayout(furniture.page());
  return furniture.evaluate(
    (section, { expected, key }) =>
      (section.querySelector(`[data-ledger-key="${CSS.escape(key)}"]`)?.getBoundingClientRect()
        .top ?? Number.NaN) - expected,
    before,
  );
};

/** 25 steps of 120 px down, then the same back up. */
const SCROLL_STEPS = [1, -1].flatMap((direction) =>
  Array.from({ length: 25 }, () => direction * 120),
);

const openFurniture = async (page: Page): Promise<Locator> => {
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  // Start from the section after hydration. The deep-link tests cover initial hash alignment.
  await scrollToSection(furniture);
  await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  await settleLayout(page);
  return furniture;
};

/** Scroll Furniture 120 px at a time, down then up, and list each step the reading row drifted. */
const scrollDrifts = async (page: Page): Promise<string[]> => {
  const furniture = await openFurniture(page);
  const found: string[] = [];
  for (const [step, distance] of SCROLL_STEPS.entries()) {
    const drift = await scrollDrift(furniture, distance);
    // Scroll anchoring snaps to whole pixels, so a subpixel row can land 1 px off.
    if (!(Math.abs(drift) <= 1)) {
      found.push(`${String(step)}: ${String(drift)}`);
    }
  }
  return found;
};

test("scrolling through Furniture in small steps keeps the reading row in place", async ({
  page,
}) => {
  // Rows run taller than the spacers' estimate, so each window step used to move the page by the
  // difference: 9 to 153 px at this width (#717).
  expect(await scrollDrifts(page)).toEqual([]);
});

test("scrolling up through Furniture in WebKit keeps the reading row in place", async ({
  baseURL,
}) => {
  // WebKit's scroll anchoring didn't absorb rows growing on their first paint: up to 151 px a step.
  // It also launches its own browser, so it needs longer than one page's tests.
  test.setTimeout(120_000);
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({
      ...devices["Desktop Safari"],
      baseURL,
      locale: "en-US",
      serviceWorkers: "block",
      timezoneId: "UTC",
      viewport: { height: 720, width: 1280 },
    });
    expect(await scrollDrifts(await context.newPage())).toEqual([]);
  } finally {
    await browser.close();
  }
});

type PagingControl = "Next rows" | "Previous rows";

/** The index of the row just past the mounted window, on the side the control pages toward. */
const adjacentRowIndex = (control: Locator, direction: PagingControl): Promise<number> =>
  control.evaluate((button, next) => {
    const list = button.closest(".row-window");
    const before = list?.querySelector<HTMLElement>("[data-rows-before]");
    const start = Number(before?.style.getPropertyValue("--unmounted"));
    return next ? start + (list?.querySelectorAll("[data-ledger-key]").length ?? 0) : start - 1;
  }, direction === "Next rows");

/** Scroll far enough that the window moves on while the paging control keeps focus. */
const moveWindowUnderFocus = async (furniture: Locator): Promise<void> => {
  const windowStart = () =>
    furniture.evaluate((section) =>
      section
        .querySelector<HTMLElement>("[data-rows-before]")
        ?.style.getPropertyValue("--unmounted"),
    );
  const start = await windowStart();
  await furniture.page().mouse.wheel(0, 2500);
  await expect.poll(windowStart).not.toBe(start);
};

const ledgerKeyAt = (furniture: Locator, rowIndex: number): Promise<string | undefined> =>
  furniture.evaluate((section, index) => {
    const before = section.querySelector<HTMLElement>("[data-rows-before]");
    const start = Number(before?.style.getPropertyValue("--unmounted"));
    return before?.parentElement?.querySelectorAll<HTMLElement>("[data-ledger-key]")[index - start]
      ?.dataset.ledgerKey;
  }, rowIndex);

/** The key of the focused row, once it's fully on screen. */
const focusedKeyInView = (furniture: Locator): Promise<string | undefined> =>
  furniture.evaluate((section) => {
    const focused = document.activeElement;
    if (!focused || !section.contains(focused)) {
      return;
    }
    const { bottom, top } = focused.getBoundingClientRect();
    return top >= 0 && bottom <= globalThis.innerHeight
      ? focused.closest<HTMLElement>("[data-ledger-key]")?.dataset.ledgerKey
      : undefined;
  });

const expectFocusOnRow = async (furniture: Locator, rowIndex: number): Promise<void> => {
  const expectedKey = await ledgerKeyAt(furniture, rowIndex);
  expect(expectedKey).toBeTruthy();
  await expect.poll(() => focusedKeyInView(furniture)).toBe(expectedKey);
};

const pageAndFindFocus = async (furniture: Locator, direction: PagingControl): Promise<void> => {
  const control = furniture.getByRole("button", { exact: true, name: direction }).first();
  await expect(control).toBeAttached();
  const adjacentIndex = await adjacentRowIndex(control, direction);
  await control.focus();
  await settleLayout(furniture.page());
  if (direction === "Next rows") {
    await moveWindowUnderFocus(furniture);
  }
  await expect(control).toBeFocused();
  await control.press("Enter");
  await expectFocusOnRow(furniture, adjacentIndex);
};

test("paging focuses the row adjacent to the window before the control took focus", async ({
  page,
}) => {
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await initializeApplication(page, "light", createStoredState());
  await gotoApplication(page, "/almanac#furniture");
  const furniture = page.getByRole("region", { exact: true, name: "Furniture" });
  await expect(furniture.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
  await settleLayout(page);

  await pageAndFindFocus(furniture, "Next rows");
  await pageAndFindFocus(furniture, "Previous rows");
});

test("closing a search result shelf returns focus to its section button", async ({ page }) => {
  await initializeApplication(
    page,
    "light",
    createStoredState({ progress: { almanac: ["clay_amphora"] } }),
  );
  await gotoApplication(page, "/almanac");
  await openSearch(page, "Clay Amphora");
  const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
  const result = artifacts.getByRole("button", { exact: true, name: "Artifacts" });
  await expect(result).toHaveAttribute("aria-expanded", "false");
  await result.press("Enter");

  await test.step("close the shelf", async () => {
    // oxlint-disable-next-line playwright/no-raw-locators -- Chromium reports an open summary as a disclosure, not a button.
    const shelf = artifacts.locator("details[open] > summary").filter({ hasText: "Completed" });
    await expect(shelf).toBeVisible();
    await shelf.press("Space");
    await expect(result).toBeFocused();
  });
});
