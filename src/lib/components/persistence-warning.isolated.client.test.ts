import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import type { toast as sonnerToast } from "svelte-sonner";
import { fromStore, writable } from "svelte/store";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PersistenceFailureKind, userState } from "#lib/stores/user-state.svelte.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

const failure = vi.hoisted(() => ({ kind: "unavailable" as PersistenceFailureKind }));
const toastError = vi.hoisted(() => vi.fn<() => string>(() => "toast-id"));
const toastDismiss = vi.hoisted(() => vi.fn<() => void>());
const downloadJson = vi.hoisted(() => vi.fn<() => void>());
const dismissPersistenceWarning = vi.hoisted(() => vi.fn<() => void>());
const generationStore = writable(1);
const generation = fromStore(generationStore);

vi.mock(import("svelte-sonner"), () => ({
  toast: { dismiss: toastDismiss, error: toastError } as unknown as typeof sonnerToast,
}));
vi.mock(import("#lib/utils/download.js"), () => ({
  BACKUP_FILE_PREFIX: "mistria-field-guide-backup" as const,
  downloadJson,
}));
vi.mock(import("#lib/stores/user-state.svelte.js"), () => ({
  userState: {
    dismissPersistenceWarning,
    exportBackup: () => '{"in":"memory"}',
    get persistenceFailed() {
      return true;
    },
    get persistenceFailureGeneration() {
      return generation.current;
    },
    get persistenceFailureKind() {
      return failure.kind;
    },
  } as unknown as typeof userState,
}));

const { default: PersistenceWarning } = await import("./persistence-warning.svelte");

interface ToastOptions {
  action?: { label: string; onClick: () => void };
  description?: string;
  id?: number | string;
  onDismiss?: () => void;
}

const shownToast = async (kind: PersistenceFailureKind): Promise<[string, ToastOptions]> => {
  failure.kind = kind;
  render(PersistenceWarning);
  await tick();

  expect(toastError).toHaveBeenCalledTimes(1);

  return toastError.mock.calls[0] as unknown as [string, ToastOptions];
};

const failTwice = async (): Promise<[ToastOptions, ToastOptions]> => {
  const [, first] = await shownToast("unavailable");
  toastError.mockReturnValueOnce("second-toast-id");
  generationStore.set(2);
  await tick();
  const [, second] = toastError.mock.lastCall as unknown as [string, ToastOptions];
  return [first, second];
};

const setUp = () => {
  pageStub.reset();
  generationStore.set(1);
  toastError.mockClear();
  toastDismiss.mockClear();
  downloadJson.mockClear();
  dismissPersistenceWarning.mockClear();
};

describe("persistenceWarning", () => {
  beforeEach(setUp);

  it("offers a backup right in the toast when a save fails", async () => {
    const [title, options] = await shownToast("unavailable");

    expect(title).toBe("We couldn’t save your last change");
    expect(options.description).toMatch(
      "Your browser won’t let the field guide store anything. Check your settings to make sure storage isn’t full or turned off. For now, make a backup so you don’t lose your changes.",
    );
    expect(options.action?.label).toBe("Make a backup");

    options.action?.onClick();

    // The in-memory export, without the reminder bookkeeping whose storage write would fail again.
    expect(downloadJson).toHaveBeenCalledExactlyOnceWith(
      '{"in":"memory"}',
      "mistria-field-guide-backup",
    );
    // Sonner skips onDismiss for an action, so the action itself has to count as dismissing.
    expect(dismissPersistenceWarning).toHaveBeenCalledTimes(1);
  });

  it("translates an active save warning in place when the locale changes", async () => {
    await shownToast("unavailable");

    pageStub.data.locale = "es";
    await tick();

    expect(toastDismiss).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenLastCalledWith(
      "No hemos podido guardar tu último cambio",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Hacer una copia" }) as unknown,
        id: "toast-id",
      }),
    );
    expect(dismissPersistenceWarning).not.toHaveBeenCalled();
  });

  it("announces another failed save in a new toast", async () => {
    await failTwice();

    expect(toastDismiss).toHaveBeenCalledExactlyOnceWith("toast-id");
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenLastCalledWith(
      "We couldn’t save your last change",
      expect.objectContaining({ id: undefined }),
    );
  });

  it("doesn't let the old toast clear a newer warning", async () => {
    const [first, second] = await failTwice();

    first.onDismiss?.();

    expect(dismissPersistenceWarning).not.toHaveBeenCalled();

    second.onDismiss?.();

    expect(dismissPersistenceWarning).toHaveBeenCalledTimes(1);
  });

  it.each<PersistenceFailureKind>(["load-blocked", "newer-data", "unreadable"])(
    "leaves %s, which blocks every edit, to the page's notice instead of a toast",
    async (kind) => {
      failure.kind = kind;
      render(PersistenceWarning);
      await tick();

      expect(toastError).not.toHaveBeenCalled();
    },
  );
});
