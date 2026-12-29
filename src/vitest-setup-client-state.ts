import { cleanup, setup } from "@testing-library/svelte";
import { flushSync, tick } from "svelte";
import { aroundEach, beforeAll, vi } from "vitest";

import { resetRowReveal } from "#lib/controllers/row-reveal.svelte.js";
import { trackingReminders } from "#lib/controllers/tracking-reminders.svelte.js";
import { overwriteGetLocale } from "#lib/i18n/locale-runtime.js";
import { updateHolds } from "#lib/pwa/update-holds.js";
import { theme } from "#lib/stores/theme.svelte.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { syncNotice } from "#lib/sync/notice.svelte.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";
import { toastState } from "#lib/test-utils/sonner-state.js";
import type { Mutable } from "#lib/utils/mutable.js";

const resetStubs = (): void => {
  resetRowReveal();
  toastState.reset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

/**
 * Clears failed, quarantined, or newer data before resetting the store. Clears again after its
 * effects flush so neither the reset's own writes nor an old debounced save survive the test.
 */
const resetStores = (): void => {
  localStorage.clear();
  userState.loadFromStorage();
  userState.resetAll();
  toolbarState.reset();
  pageStub.reset();
  syncNotice.dismiss();
  theme.set("system");
  overwriteGetLocale();
  flushSync();
  localStorage.clear();
};

const resetPage = (): void => {
  sessionStorage.clear();
  document.body.replaceChildren();
  document.documentElement.classList.remove("dark");
  document.querySelector('meta[name="theme-color"]')?.remove();
};

const resetSharedState = (): void => {
  resetStubs();
  resetStores();
  resetPage();
  trackingReminders.closeInstall();
  updateHolds.reset();
};

// Store initialization can write defaults before the first test on a fresh worker.
beforeAll(resetSharedState);

/** Unmounts the test's components & resets everything, noting whether an update hold leaked. */
const tearDown = async (hold: Mutable<{ leaked: boolean }>): Promise<void> => {
  try {
    await tick();
  } finally {
    try {
      cleanup();
    } finally {
      hold.leaked = updateHolds.held;
      resetSharedState();
    }
  }
};

// The outer hook runs even if a test fails. Unmount with the test's stubs still installed so
// component teardown cancels its own timers, listeners, and frames through the same APIs it used.
aroundEach(async (runTest) => {
  await setup();
  const hold = { leaked: false };
  try {
    await runTest();
  } finally {
    await tearDown(hold);
  }
  // Save import & backup restore release their reload holds when unmounted. This check follows the
  // `finally` so a failing test keeps its own error, and the reset keeps the next test unaffected.
  if (hold.leaked) {
    throw new Error("A client test left an app update hold active");
  }
});
