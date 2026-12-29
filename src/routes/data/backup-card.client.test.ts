import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { userState } from "#lib/stores/user-state.svelte.js";
import { enableSpoilers } from "#lib/test-utils/spoilers.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

import BackupCard from "./backup-card.svelte";

const requireBlob = (value: unknown, message: string): Blob => {
  if (!(value instanceof Blob)) {
    throw new TypeError(message);
  }
  return value;
};

const restoreFromFile = async (file: File) => {
  await fireEvent.click(screen.getByRole("button", { name: "Restore from backup" }));
  const input = screen.getByLabelText("Choose a backup file to restore");
  await fireEvent.change(input, { target: { files: [file] } });
};

const setUp = async () => {
  await userState.startTrackingByHand();
};

const downloadTrackerBackup = async () => {
  enableSpoilers();
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mistria/backup");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue(undefined);
  render(BackupCard, { open: true });

  await fireEvent.click(screen.getByRole("button", { name: "Export backup" }));

  expect(createObjectURL).toHaveBeenCalledTimes(1);

  const [[blob]] = createObjectURL.mock.calls;
  const download = requireBlob(blob, "Expected the backup download to use a Blob");
  return { click, download, revokeObjectURL };
};

const expectDatedBackupDownload = (click: ReturnType<typeof vi.fn<() => void>>) => {
  expect(click).toHaveBeenCalledTimes(1);

  const anchor = click.mock.instances[0] as HTMLAnchorElement;

  expect(anchor.download).toMatch(/^mistria-field-guide-backup-\d{4}-\d{2}-\d{2}\.json$/u);
  expect(anchor.href).toBe("blob:mistria/backup");
};

describe("<BackupCard> export", () => {
  beforeEach(setUp);

  it("downloads the serialized state as a dated JSON file", async () => {
    const { click, download, revokeObjectURL } = await downloadTrackerBackup();

    expect(download.type).toBe("application/json");
    await expect(download.text()).resolves.toBe(userState.exportBackup());

    expectDatedBackupDownload(click);

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mistria/backup");
  });
});

describe("<BackupCard> restore", () => {
  beforeEach(setUp);

  it("replaces the current state from a valid backup and announces success", async () => {
    userState.setRenown(7);
    const backup = userState.exportBackup();
    userState.resetAll();

    expect(userState.state.progress.renown).toBe(0);

    render(BackupCard, { open: true });

    await restoreFromFile(new File([backup], "backup.json", { type: "application/json" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("All set, your backup is restored!");
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(userState.state.progress.renown).toBe(7);
    expect(screen.getByRole("button", { name: "Restore from backup" })).toBeEnabled();
  });

  it("rejects malformed JSON and leaves the current state untouched", async () => {
    enableSpoilers();
    const before = userState.exportBackup();
    render(BackupCard, { open: true });

    await restoreFromFile(new File(["{not json"], "broken.json", { type: "application/json" }));

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "This doesn’t look like a backup file, so we left your progress as it was. Make sure you picked one you downloaded from here.",
    );
    expect(screen.getByRole("status")).toHaveTextContent("");
    expect(userState.exportBackup()).toBe(before);
  });

  it("rejects a backup missing required fields", async () => {
    render(BackupCard, { open: true });

    await restoreFromFile(new File(['{"version":1}'], "partial.json"));

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "This backup is missing some data, so we left your progress as it was. It might be damaged, or from a different app.",
    );
  });

  it("rejects a backup from a newer version", async () => {
    render(BackupCard, { open: true });

    const future = JSON.stringify({ version: CURRENT_SERIALIZATION_VERSION + 1 });
    await restoreFromFile(new File([future], "future.json"));

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "A time traveler! That backup seems to be from a future version of the field guide. To be safe, we left your progress as it was. Reload this page to get the latest update, then try again.",
    );
  });

  it("reports an unreadable file", async () => {
    const file = new File(["{}"], "unreadable.json");
    vi.spyOn(file, "text").mockRejectedValue(new DOMException("read failed", "NotReadableError"));
    render(BackupCard, { open: true });

    await restoreFromFile(file);

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "We couldn’t open that file, so we left your progress as it was. Make sure you picked a backup you downloaded from here.",
    );
    expect(screen.getByRole("button", { name: "Restore from backup" })).toBeEnabled();
  });

  it("clears a previous error once a later restore succeeds", async () => {
    render(BackupCard, { open: true });
    await restoreFromFile(new File(["{not json"], "broken.json"));
    await screen.findByRole("alert");

    await restoreFromFile(new File([userState.exportBackup()], "backup.json"));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("All set, your backup is restored!");
    });

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

const downloadUnreadableProgress = async () => {
  const invalid = "{not json";
  localStorage.setItem("mistria-fyi:progress", invalid);
  userState.loadFromStorage();
  const createObjectURL = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:mistria/unreadable");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue(undefined);
  render(BackupCard, { open: true });

  await fireEvent.click(screen.getByRole("button", { name: "Download unreadable data" }));
  return { click, createObjectURL, invalid };
};

describe("<BackupCard> unreadable data", () => {
  beforeEach(setUp);

  it("hides the download action when nothing was quarantined", () => {
    render(BackupCard, { open: true });

    expect(screen.queryByRole("button", { name: "Download unreadable data" })).toBeNull();
  });

  it("downloads stored progress that couldn't be read", async () => {
    const { click, createObjectURL, invalid } = await downloadUnreadableProgress();

    const [[blob]] = createObjectURL.mock.calls;
    const download = requireBlob(blob, "Expected the unreadable download to use a Blob");

    await expect(download.text()).resolves.toBe(invalid);

    const anchor = click.mock.instances[0] as HTMLAnchorElement;

    expect(anchor.download).toMatch(/^mistria-field-guide-unreadable-\d{4}-\d{2}-\d{2}\.json$/u);
  });
});
