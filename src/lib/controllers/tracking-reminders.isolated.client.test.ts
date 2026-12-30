import type { toast as sonnerToast } from "svelte-sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PROGRESS_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";

const notifications = vi.hoisted(() => ({
  dismiss: vi.fn<() => void>(),
  show: vi.fn<() => number>(() => 1),
}));
vi.mock(import("svelte-sonner"), () => ({
  toast: Object.assign(notifications.show, {
    dismiss: notifications.dismiss,
  }) as unknown as typeof sonnerToast,
}));

const persist = vi.fn<() => Promise<boolean>>(() => Promise.resolve(false));

const open = async (ios = true) => {
  vi.stubGlobal("navigator", {
    maxTouchPoints: ios ? 5 : 0,
    platform: ios ? "iPhone" : "Linux",
    storage: { persist },
    userAgent: ios ? "iPhone Safari" : "Firefox",
  });
  const { loadSharedUi } = await import("#lib/i18n/shared-ui.js");
  await loadSharedUi("en");
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  const { trackingReminders } = await import("./tracking-reminders.svelte.js");
  userState.loadFromStorage();
  return { controller: trackingReminders, store: userState };
};

type OpenTracking = Awaited<ReturnType<typeof open>>;
type Reminders = NonNullable<OpenTracking["store"]["reminders"]>;

const expectInstallReminderShown = (
  controller: OpenTracking["controller"],
  store: OpenTracking["store"],
) => {
  expect(controller.installOpen).toBe(true);
  expect(store.reminders?.install).toMatchObject({
    fingerprint: store.progressFingerprint,
  });
  expect(store.reminders?.install?.shownAt).toBeTypeOf("number");
};

const reopenProgressWithSavedReminders = async (reminders: Reminders) => {
  const { store: previous } = await open(false);
  await previous.mergeFromSave({ mineFloor: 7 });

  await expect(previous.updateReminders(() => reminders)).resolves.toBe(true);

  await vi.runAllTimersAsync();
  const before = localStorage.getItem(PROGRESS_STORAGE_KEY);

  vi.resetModules();
  const write = vi.spyOn(localStorage, "setItem");
  const { controller, store } = await open(false);
  return { before, controller, store, write };
};

const expectSavedProgressAndReminders = (
  store: Awaited<ReturnType<typeof reopenProgressWithSavedReminders>>["store"],
  reminders: Reminders,
) => {
  expect(store.state.progress.mineFloor).toBe(7);
  expect(store.trackingLane).toBe("manual");
  expect(store.reminders).toStrictEqual(reminders);
};

const setUpReminders = () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", memoryStorage({}));
};

const tearDownReminders = async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
};

describe("tracking reminders after choosing a tracking lane", () => {
  beforeEach(setUpReminders);

  afterEach(tearDownReminders);

  it("requests persistence and shows the install transfer steps when choosing by hand on iOS", async () => {
    const { controller, store } = await open();

    await expect(controller.chooseHandTracking()).resolves.toBe(true);
    expect(store.trackingLane).toBe("manual");
    expect(persist).toHaveBeenCalledTimes(1);

    expectInstallReminderShown(controller, store);

    controller.closeInstall(true);
    await controller.opened();

    expect(controller.installOpen).toBe(false);
    expect(store.reminders?.install?.dismissed).toBe(true);
  });

  it("does not nudge non-iOS players but still requests persistence", async () => {
    const { controller } = await open(false);
    await controller.chooseHandTracking();

    expect(persist).toHaveBeenCalledTimes(1);
    expect(controller.installOpen).toBe(false);
  });

  it.each([
    {
      reminders: { backupFacts: 1, install: { dismissed: true as const } },
      timing: "without a timestamp",
    },
    {
      reminders: { backupFacts: 1, install: { dismissed: true as const }, lastOpenedAt: 1000 },
      timing: "with an old timestamp",
    },
  ])(
    "opens unchanged progress saved $timing without writing when no reminder is due",
    async ({ reminders }) => {
      const { before, controller, store, write } =
        await reopenProgressWithSavedReminders(reminders);
      expectSavedProgressAndReminders(store, reminders);

      await controller.opened();
      await vi.runAllTimersAsync();

      expect(write).not.toHaveBeenCalled();
      expect(localStorage.getItem(PROGRESS_STORAGE_KEY)).toBe(before);
      expect(persist).toHaveBeenCalledTimes(1);
      expect(notifications.show).not.toHaveBeenCalled();
      expect(controller.installOpen).toBe(false);
    },
  );

  it("treats a denied persistence request as best effort", async () => {
    persist.mockRejectedValueOnce(new DOMException("Denied", "SecurityError"));
    const { controller, store } = await open(false);

    await expect(controller.chooseHandTracking()).resolves.toBe(true);
    expect(store.trackingLane).toBe("manual");
  });
});

const earnBackupReminderWhileInstallIsOpen = async () => {
  const { controller, store } = await open();
  await controller.chooseHandTracking();
  const { trackerData } = await import("#lib/data/index.js");
  const ids = Object.keys(trackerData.items).slice(0, 110);

  expect(ids).toHaveLength(110);

  for (const id of ids) {
    store.toggleAlmanacItem(id as keyof typeof trackerData.items);
  }

  expect(store.factCount).toBeGreaterThanOrEqual(100);

  return { controller, store };
};

const earnBackupReminderBeforeInstallCheck = async () => {
  const { controller, store } = await open();
  await store.startTrackingByHand();
  const { trackerData } = await import("#lib/data/index.js");
  for (const id of Object.keys(trackerData.items).slice(0, 110)) {
    store.toggleAlmanacItem(id as keyof typeof trackerData.items);
  }

  expect(store.factCount).toBeGreaterThanOrEqual(100);

  return controller;
};

const holdBackupWrite = async (
  controller: Awaited<ReturnType<typeof earnBackupReminderBeforeInstallCheck>>,
) => {
  const gate = Promise.withResolvers<undefined>();
  const request = vi.fn<(_name: string, action: () => unknown) => Promise<unknown>>(
    async (_name: string, action: () => unknown) => {
      await gate.promise;
      return action();
    },
  );
  vi.stubGlobal("navigator", {
    locks: { request },
    maxTouchPoints: 5,
    platform: "iPhone",
    userAgent: "iPhone Safari",
  });
  const backup = controller.checkBackup();
  await vi.waitFor(() => {
    expect(request).toHaveBeenCalledWith("mistria-fyi:progress-write", expect.any(Function));
  });
  return { backup, gate };
};

const resetAfterLargeBackupReminder = async () => {
  const { controller, store } = await open(false);
  await store.startTrackingByHand();
  await store.updateReminders(() => ({ backupFacts: 1000, install: { dismissed: true } }));
  store.resetProgress();
  return { controller, store };
};

describe("tracking reminders backup & installation", () => {
  beforeEach(setUpReminders);

  afterEach(tearDownReminders);

  it("waits to suggest a due backup until installation guidance closes", async () => {
    const { controller, store } = await earnBackupReminderWhileInstallIsOpen();
    await controller.checkBackup();

    expect(notifications.show).not.toHaveBeenCalled();

    controller.closeInstall();
    await controller.checkBackup();

    expect(notifications.show).toHaveBeenCalledTimes(1);
    expect(store.reminders?.backupFacts).toBe(store.factCount);

    await controller.checkBackup();

    expect(notifications.show).toHaveBeenCalledTimes(1);
  });

  it("queues an install check while a backup write waits for another tab", async () => {
    const controller = await earnBackupReminderBeforeInstallCheck();
    const { backup, gate } = await holdBackupWrite(controller);
    const install = controller.checkInstall("milestone");
    gate.resolve(undefined);
    await Promise.all([backup, install]);

    expect(controller.installOpen).toBe(true);
    expect(notifications.dismiss).toHaveBeenCalledWith(1);
  });

  it("suggests another backup after resetting a large previous collection", async () => {
    const { controller, store } = await resetAfterLargeBackupReminder();
    const { trackerData } = await import("#lib/data/index.js");
    for (const id of Object.keys(trackerData.items).slice(0, 100)) {
      store.toggleAlmanacItem(id as keyof typeof trackerData.items);
      // The first check applies the starter items; undo them so the count stays at the 100 checks.
      store.starterItems?.undo();
    }

    expect(store.factCount).toBe(100);

    await controller.checkBackup();

    expect(notifications.show).toHaveBeenCalledTimes(1);
    expect(store.reminders?.install?.dismissed).toBe(true);
  });
});

describe("tracking reminders clock guidance", () => {
  beforeEach(setUpReminders);

  afterEach(tearDownReminders);

  it("raises the clock hint after choosing by hand on an empty farm, until it is cleared", async () => {
    const { controller } = await open(false);

    expect(controller.clockHint).toBe(false);

    await controller.chooseHandTracking();

    expect(controller.clockHint).toBe(true);

    controller.clearClockHint();

    expect(controller.clockHint).toBe(false);
  });

  it("raises no clock hint when the farm already has progress", async () => {
    const { controller, store } = await open(false);
    await store.mergeFromSave({ mineFloor: 7 });
    await controller.chooseHandTracking();

    expect(controller.clockHint).toBe(false);
  });

  it("starts without the clock hint after a reload", async () => {
    const first = await open(false);
    await first.controller.chooseHandTracking();

    expect(first.controller.clockHint).toBe(true);

    vi.resetModules();
    const second = await open(false);

    expect(second.controller.clockHint).toBe(false);
  });
});
