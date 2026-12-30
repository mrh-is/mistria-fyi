import { expect } from "@playwright/test";
import type { Page, Response } from "@playwright/test";

import type { SerializedState } from "../../../src/lib/stores/progress-storage/schemas.js";
import {
  PREFERENCES_STORAGE_KEY,
  PROGRESS_STORAGE_KEY,
} from "../../../src/lib/stores/storage-keys.js";
import type { SerializedPreferences } from "../../../src/lib/stores/user-state.svelte.js";
import type { DeviceLocalState } from "../../../src/lib/sync/lane-state.js";
import { THEME_STORAGE_KEY } from "../../../src/lib/theme.js";
import { CURRENT_SERIALIZATION_VERSION } from "../../../src/lib/types/user-progress.js";
import type { AccessibilityTheme } from "./violations.js";

/**
 * Every progress field the store writes; `lastSavePlaytime` only once a save was applied, &
 * `lastSaveUnordered` only after a save whose playtime couldn't be read.
 */
type SerializedProgress = Omit<
  Required<SerializedState["progress"]>,
  "lastSavePlaytime" | "lastSaveUnordered"
>;

/** The two localStorage blobs the store reads at startup: progress and this device's preferences. */
interface StoredState {
  preferences: SerializedPreferences;
  progress: { local?: DeviceLocalState } & SerializedState;
}

/** Builds progress & preferences blobs in the store's current serialized shapes and version. */
const createStoredState = (
  overrides: {
    progress?: Partial<SerializedProgress>;
    worldState?: SerializedState["worldState"];
  } & Partial<SerializedPreferences> = {},
): StoredState => {
  const progress: SerializedProgress = {
    almanac: [],
    almanacRecipes: [],
    animalCosmetics: {},
    animals: {},
    breakUpsDisabled: false,
    childChoice: "undeclared",
    cosmetics: [],
    hasUpperFloor: false,
    heartLevels: {},
    mineFloor: 0,
    mountAppearances: [],
    museum: [],
    petCosmetics: [],
    petSkins: [],
    provenance: {},
    questStates: {},
    reachedSeason: "spring",
    renown: 0,
    resolutions: {},
    skillLevels: {},
    spells: [],
    unlockedPerks: [],
    villagerRelationships: {},
    ...overrides.progress,
  };

  return {
    preferences: {
      everythingGrouping: "category",
      showSpoilers: overrides.showSpoilers ?? false,
    },
    progress: {
      local: { trackingLane: "manual" },
      progress,
      version: CURRENT_SERIALIZATION_VERSION,
      worldState: overrides.worldState ?? { season: "spring", weather: "calm" },
    },
  };
};

const expectResolvedTheme = async (page: Page, theme: AccessibilityTheme): Promise<void> => {
  // oxlint-disable-next-line playwright/no-raw-locators -- the theme class lives on the document element, which has no role
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /\bdark\b/u : /^(?!.*\bdark\b)/u,
  );
};

/** Switch through the hydrated UI without navigating or replacing the current state. */
const switchTheme = async (page: Page, theme: AccessibilityTheme): Promise<void> => {
  const trigger = page.getByRole("button", { exact: true, name: "Quick settings" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Quick settings" });
  await dialog
    .getByRole("radio", { exact: true, name: theme === "dark" ? "Dark" : "Light" })
    .click();
  await expectResolvedTheme(page, theme);
  await trigger.click();
  await expect(dialog).toBeHidden();
};

/** Selector for the marker the root layout stamps once the client has hydrated. */
const HYDRATED_SELECTOR = 'html[data-hydrated="true"]';

/**
 * Navigates and waits for interaction readiness. A control clicked between
 * the server-rendered paint and `onMount` drops the event, which showed up as flaky interaction
 * failures under parallel workers (#330).
 */
const gotoApplication = async (page: Page, path: string): Promise<null | Response> => {
  const response = await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.locator(HYDRATED_SELECTOR).waitFor({ state: "attached" });
  return response;
};

const gotoRenderedApplication = async (page: Page, path: string): Promise<null | Response> => {
  const response = await gotoApplication(page, path);
  await waitForRendering(page);
  return response;
};

/** Asset/layout readiness for geometry and contrast checks, including newly expanded content. */
const waitForRendering = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Let hydration and state changes reach the next painted frame before inspecting animations.
    const painted = Promise.withResolvers<void>();
    requestAnimationFrame(() => {
      painted.resolve();
    });
    await painted.promise;
  });
  await page.waitForFunction(() =>
    [...document.images].every((image) => {
      // Below-the-fold lazy images have not been requested yet. Broken images are settled too;
      // their application fallback and the existing assertions determine whether they are valid.
      if (image.complete || !image.checkVisibility({ contentVisibilityAuto: true })) {
        return true;
      }
      if (image.loading !== "lazy") {
        return false;
      }
      const box = image.getBoundingClientRect();
      const inViewport =
        box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
      return !inViewport;
    }),
  );
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => {
      const iterations = animation.effect?.getComputedTiming().iterations;
      return iterations === Infinity || animation.playState === "finished";
    }),
  );
};

const initializeApplication = async (
  page: Page,
  theme: "system" | AccessibilityTheme,
  state?: StoredState,
): Promise<void> => {
  await page.addInitScript(
    ({ entries, themeKey, themePreference }) => {
      localStorage.clear();
      localStorage.setItem(themeKey, themePreference);
      for (const [key, value] of entries) {
        localStorage.setItem(key, value);
      }
    },
    {
      entries: state
        ? [
            [PREFERENCES_STORAGE_KEY, JSON.stringify(state.preferences)],
            [PROGRESS_STORAGE_KEY, JSON.stringify(state.progress)],
          ]
        : [],
      themeKey: THEME_STORAGE_KEY,
      themePreference: theme,
    },
  );
};

export {
  createStoredState,
  expectResolvedTheme,
  gotoApplication,
  gotoRenderedApplication,
  HYDRATED_SELECTOR,
  initializeApplication,
  switchTheme,
  waitForRendering,
};
export type { StoredState };
