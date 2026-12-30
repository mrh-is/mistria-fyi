import type { afterNavigate, goto, onNavigate } from "$app/navigation";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

// The receiver's surfaces, against a following device that has every reason to show them.
vi.mock(import("$app/state"), () => import("#lib/test-utils/page-stub.svelte.js"));
vi.mock(import("$app/navigation"), () => ({
  afterNavigate: vi.fn<typeof afterNavigate>(),
  goto: vi.fn<typeof goto>(),
  onNavigate: vi.fn<typeof onNavigate>(),
}));

const PROGRESS_KEY = "mistria-fyi:progress";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const NOW = Date.UTC(2026, 9, 31, 12);
const DAY = 86_400_000;

const storedProgress = (): string => {
  const progress = {
    almanac: [],
    animalCosmetics: {},
    animals: {},
    cosmetics: [],
    mineFloor: 0,
    museum: [],
    renown: 0,
    spells: [],
  };
  const worldState = { season: "spring", weather: "calm" };
  const backup = { lastImport: null, progress, version: 3, worldState };
  return JSON.stringify({
    ...backup,
    local: {
      farmSwitchBackup: { backup, farmName: "Old Acres", savedAt: NOW - DAY },
      // Long enough ago that the gap slip would show.
      syncFreshness: { gaps: [], modified: NOW - 5 * DAY },
      syncLane: { key: KEY, kind: "following" },
    },
  });
};

const loadStore = async (): Promise<void> => {
  vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: storedProgress() }));
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
};

const renderToolbar = async (): Promise<void> => {
  const [{ default: Harness }, { FeedbackContext }] = await Promise.all([
    import("#lib/components/toolbar-footer.test-harness.svelte"),
    import("#lib/feedback/context.svelte.js"),
  ]);
  render(Harness, {
    feedbackContext: new FeedbackContext(),
    metadata: {
      description: "Test page.",
      title: "Test",
      toolbar: { clock: true, filter: true, search: true },
    },
  });
  await tick();
};

const renderCard = async (): Promise<void> => {
  const { default: BackupCard } = await import("../../../routes/data/backup-card.svelte");
  render(BackupCard, { open: true });
  await tick();
};

const setUp = () => {
  vi.setSystemTime(NOW);
  pageStub.reset();
  pageStub.navigate("/en");
};

const tearDown = async () => {
  cleanup();
  await tick();
  vi.useRealTimers();
  vi.unstubAllGlobals();
};

const expectLongSyncGapNotice = async () => {
  await loadStore();
  await renderToolbar();
  const button = screen.getByRole("button", { name: /^Save file sync:/u });

  expect(button).toHaveAccessibleName("Save file sync: no new saves in a while");
  expect(screen.getByText("Haven’t heard from your game in 5 days")).toBeVisible();

  return button;
};

describe("the status button", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("appears on a syncing device, with its dot & slip after a long gap", async () => {
    const button = await expectLongSyncGapNotice();

    await fireEvent.click(button);
    await tick();

    expect(screen.getByText("Last save file")).toBeVisible();
    expect(button).toHaveAttribute("aria-expanded", "true");

    await fireEvent.click(button);
    await tick();

    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("closes its panel when the lane ends (F8)", async () => {
    await loadStore();
    await renderToolbar();
    await fireEvent.click(screen.getByRole("button", { name: /^Save file sync:/u }));
    await tick();

    expect(screen.getByText("Last save file")).toBeVisible();

    const { userState } = await import("#lib/stores/user-state.svelte.js");
    await userState.stopSyncing();
    await tick();

    expect(screen.queryByRole("button", { name: /^Save file sync:/u })).toBeNull();

    // The panel animates out.
    await waitFor(() => {
      expect(screen.queryByText("Save file from")).toBeNull();
    });
  });
});

describe("the farm-switch backup", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("is offered by name, confirms, & restores", async () => {
    await loadStore();
    await renderCard();
    const offer = screen.getByRole("button", { name: /^Backup of Old Acres, from /u });
    await fireEvent.click(offer);
    await tick();

    expect(screen.getByText("Restore this backup?")).toBeVisible();

    await fireEvent.click(screen.getByRole("button", { name: "Restore it" }));
    await tick();

    expect(screen.getAllByText("Restored that backup.").length).toBeGreaterThan(0);
  });
});
