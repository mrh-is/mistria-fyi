import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import type { toast as sonnerToast } from "svelte-sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PersistenceFailureKind, userState } from "#lib/stores/user-state.svelte.js";

const failure = vi.hoisted(() => ({ kind: "unavailable" as PersistenceFailureKind }));
const toastError = vi.hoisted(() => vi.fn<() => string>(() => "toast-id"));
const downloadJson = vi.hoisted(() => vi.fn<() => void>());
const dismissPersistenceWarning = vi.hoisted(() => vi.fn<() => void>());

vi.mock(import("svelte-sonner"), () => ({
  toast: { dismiss: vi.fn<() => void>(), error: toastError } as unknown as typeof sonnerToast,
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
      return 1;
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
}

const shownToast = async (kind: PersistenceFailureKind): Promise<[string, ToastOptions]> => {
  failure.kind = kind;
  render(PersistenceWarning);
  await tick();

  expect(toastError).toHaveBeenCalledTimes(1);

  return toastError.mock.calls[0] as unknown as [string, ToastOptions];
};

describe("<PersistenceWarning>", () => {
  beforeEach(() => {
    toastError.mockClear();
    downloadJson.mockClear();
    dismissPersistenceWarning.mockClear();
  });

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

  it("explains a load the browser refused, with nothing to back up", async () => {
    const [title, options] = await shownToast("load-blocked");

    expect(title).toBe("We can’t reach your saved progress");
    expect(options.description).toMatch(
      "Your browser won’t let the field guide read its storage, so your progress isn’t showing. Nothing has been erased. Check your settings to make sure storage isn’t turned off, then reload the page.",
    );
    expect(options.action).toBeUndefined();
  });
});
