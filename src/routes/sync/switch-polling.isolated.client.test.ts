import type { goto } from "$app/navigation";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReadSave } from "#lib/sync/read-save.js";
import type { switchCode } from "#lib/sync/sharing.js";
import type { retryPendingRetires } from "#lib/sync/sharing/retires.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

const navigation = vi.hoisted(() => ({
  afterNavigate: vi.fn<() => void>(),
  goto: vi.fn<typeof goto>(),
}));
const mocks = vi.hoisted(() => ({
  retryPendingRetires: vi.fn<typeof retryPendingRetires>(),
  switchCode: vi.fn<typeof switchCode>(),
}));
vi.mock(import("#lib/sync/sharing.js"), async (importOriginal) => {
  const sharing = await importOriginal();
  return { ...sharing, switchCode: mocks.switchCode };
});
vi.mock(import("#lib/sync/sharing/retires.js"), async (importOriginal) => {
  const retires = await importOriginal();
  return { ...retires, retryPendingRetires: mocks.retryPendingRetires };
});
vi.mock(import("$app/state"), () => import("#lib/test-utils/page-stub.svelte.js"));
vi.mock(import("$app/navigation"), () => navigation);

const PROGRESS_KEY = "mistria-fyi:progress";
const CURRENT_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const SWITCH_KEY = "BBECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

const storedProgress = (): string =>
  JSON.stringify({
    lastImport: null,
    local: { syncLane: { key: CURRENT_KEY, kind: "following" } },
    progress: {
      almanac: [],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      mineFloor: 0,
      museum: [],
      renown: 3,
      spells: [],
    },
    version: 3,
    worldState: { season: "spring", weather: "calm" },
  });

const openPendingCodeSwitch = async () => {
  mocks.switchCode.mockResolvedValueOnce({ kind: "empty" }).mockResolvedValueOnce({
    kind: "applied",
    save: { modified: 1_700_000_000_000 } as ReadSave,
  });
  vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: storedProgress() }));

  const [{ userState }, { default: SyncPage }] = await Promise.all([
    import("#lib/stores/user-state.svelte.js"),
    import("./+page.svelte"),
  ]);
  userState.loadFromStorage();
  render(SyncPage);
  await tick();
  await tick();

  expect(navigation.goto).toHaveBeenNthCalledWith(1, "/en/sync", {
    replace: true,
    shallow: true,
    state: { categoryLedgerFolds: {} },
  });

  return userState;
};

const acceptCodeSwitchBeforeSaveArrives = async (
  userState: Awaited<ReturnType<typeof openPendingCodeSwitch>>,
) => {
  await fireEvent.click(screen.getByRole("button", { name: "Switch it" }));
  await tick();

  await expect(screen.findByRole("heading", { name: "Almost there" })).resolves.toBeVisible();
  expect(userState.syncLane).toStrictEqual({ key: CURRENT_KEY, kind: "following" });
  expect(userState.state.progress.renown).toBe(3);
  expect(mocks.switchCode).toHaveBeenCalledTimes(1);
};

describe("switching to a code without a save", () => {
  beforeEach(() => {
    pageStub.reset();
    pageStub.navigate(`/en/sync#${SWITCH_KEY}`);
    pageStub.state = { categoryLedgerFolds: {} };
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    navigation.goto.mockReset();
    mocks.retryPendingRetires.mockReset();
    mocks.switchCode.mockReset();
    mocks.retryPendingRetires.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    cleanup();
    await tick();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("retries the same code until a save applies without changing the current lane", async () => {
    const userState = await openPendingCodeSwitch();
    await acceptCodeSwitchBeforeSaveArrives(userState);

    await vi.advanceTimersByTimeAsync(30_000);
    await tick();

    expect(mocks.switchCode).toHaveBeenCalledTimes(2);
    expect(mocks.switchCode.mock.calls).toStrictEqual([
      [SWITCH_KEY, expect.any(Function)],
      [SWITCH_KEY, expect.any(Function)],
    ]);
    expect(navigation.goto).toHaveBeenCalledWith("/en");
  });
});
