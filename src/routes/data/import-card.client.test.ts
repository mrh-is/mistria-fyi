import { fireEvent, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { MAX_COMPRESSED_SIZE } from "#lib/engine/parse-sav.js";
import { PROGRESS_STORAGE_KEY, QUARANTINE_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { buildSavFile } from "#lib/test-utils/sav.js";
import { enableSpoilers } from "#lib/test-utils/spoilers.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import { recordKeys } from "#lib/utils/record.js";

import ImportCard from "./import-card.svelte";

const setUp = async () => {
  await userState.startTrackingByHand();
};

const importFiles = async (files: File[]) => {
  renderWithFeedback(ImportCard, { open: true });
  await fireEvent.change(screen.getByLabelText("Choose save files to import"), {
    target: { files },
  });
};

describe("finding the save file", () => {
  beforeEach(setUp);

  it("keeps the key caps & file suffix inside each step's sentence", async () => {
    renderWithFeedback(ImportCard, { open: true });
    await fireEvent.click(screen.getByRole("button", { name: "Where is my save file?" }));

    const dialog = await screen.findByRole("dialog");
    const steps = within(dialog)
      .getAllByRole("listitem")
      .map((step) => step.textContent.replaceAll(/\s+/gu, " ").trim());

    expect(steps).toContain("Press Win + R to open the Run dialog");
    expect(steps).toContain("Drag the file ending in -autosave.sav onto the drop zone above.");
  });
});

const dropFiles = async (files: File[]) => {
  renderWithFeedback(ImportCard, { open: true });
  await fireEvent.drop(screen.getByRole("button", { name: "browse files" }), {
    dataTransfer: { files },
  });
};

const openDifferentFarmConfirmation = async () => {
  const save = buildSavFile(
    { player: { items_acquired: ["animated_waterfall_v2"] } },
    "game-456-autosave.sav",
  );

  await userState.mergeFromSave(
    { renown: 7 },
    {
      metadata: {
        farmName: "Fern",
        identity: { creationVersion: null, saveNumber: "123" },
        importedAt: Date.now(),
        playerName: null,
      },
    },
  );
  const before = userState.exportBackup();
  await importFiles([save]);
  const dialog = await screen.findByRole("dialog", { name: "This save is for a different farm" });
  return { before, dialog, save };
};

const cancelDifferentFarmImport = async (before: string, dialog: HTMLElement) => {
  expect(userState.exportBackup()).toBe(before);

  await fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(dialog).not.toBeInTheDocument();
  });

  expect(userState.exportBackup()).toBe(before);
};

const retryAndMergeDifferentFarm = async (save: File) => {
  await fireEvent.change(screen.getByLabelText("Choose save files to import"), {
    target: { files: [save] },
  });
  const retry = await screen.findByRole("dialog");
  await fireEvent.click(within(retry).getByRole("button", { name: "Merge progress" }));
  await waitFor(() => {
    expect(screen.getByRole("status")).toHaveTextContent("Import completed.");
  });

  expect(userState.state.progress.renown).toBe(7);
  expect(userState.state.lastImport?.identity.saveNumber).toBe("456");
};

describe("save import next steps & explicit merging", () => {
  beforeEach(setUp);

  it("offers a next step after success without a desktop transfer callback", async () => {
    await importFiles([buildSavFile({ player: { items_acquired: [] } })]);
    const next = await screen.findByRole("link", { name: "See what’s left" });

    expect(next).toBeVisible();
    expect(next).toHaveAttribute("href", "/en/everything");
  });

  it("can cancel a different farm, then explicitly merge it without losing progress", async () => {
    const { before, dialog, save } = await openDifferentFarmConfirmation();
    await cancelDifferentFarmImport(before, dialog);
    await retryAndMergeDifferentFarm(save);

    const source = screen.getByText("Imported from game-456-autosave.sav");

    expect(source).not.toBeVisible();
    expect(screen.queryByText("Imported from player.json")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See what’s left" })).toHaveAttribute(
      "href",
      "/en/everything",
    );
  });
});

const openRenamedSaveConfirmation = async () => {
  const save = buildSavFile(
    { player: { farm_name: "Moss", items_acquired: ["animated_waterfall_v2"] } },
    "renamed.sav",
  );
  await userState.mergeFromSave(
    { renown: 7 },
    {
      metadata: {
        farmName: "Fern",
        identity: { creationVersion: null, saveNumber: "123" },
        importedAt: Date.now(),
        playerName: null,
      },
    },
  );
  const before = userState.exportBackup();
  const stored = localStorage.getItem(PROGRESS_STORAGE_KEY);

  await importFiles([save]);
  const dialog = await screen.findByRole("dialog", {
    name: "Is this the farm you’ve been tracking?",
  });
  return { before, dialog, stored };
};

const dismissRenamedSaveConfirmation = async (before: string, dialog: HTMLElement) => {
  expect(userState.exportBackup()).toBe(before);

  await fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

  expect(dialog).toBeInTheDocument();
  expect(dialog).toHaveAttribute("data-state", "closed");
  expect(dialog).toHaveTextContent("Is this the farm you’ve been tracking?");
  expect(dialog).toHaveTextContent(
    "We can’t tell which farm this save belongs to. If you merge it, we’ll add its progress to what you’ve already tracked.",
  );
};

describe("save import farm confirmation", () => {
  beforeEach(setUp);

  it("can cancel a renamed save without changing the tracked farm or its progress", async () => {
    const { before, dialog, stored } = await openRenamedSaveConfirmation();
    await dismissRenamedSaveConfirmation(before, dialog);

    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
    });

    expect(localStorage.getItem(PROGRESS_STORAGE_KEY)).toBe(stored);

    userState.loadFromStorage();

    expect(userState.exportBackup()).toBe(before);
  });

  it("imports unnumbered progress into a hand-tracked lane without a farm question", async () => {
    await importFiles([
      buildSavFile(
        { player: { farm_name: "Fern", items_acquired: [], name: "Ada" } },
        "renamed.sav",
      ),
    ]);
    const history = await screen.findByTestId("last-import");

    for (const label of ["Fern · Ada", "Last imported now", "unknown version"]) {
      expect(history).toHaveTextContent(label);
    }

    expect(screen.getByText(/Created in unknown version/u)).not.toBeVisible();
    expect(history.querySelector("summary")).toHaveTextContent("Save details");
    expect(userState.state.lastImport?.identity).toStrictEqual({
      creationVersion: null,
      saveNumber: null,
    });
  });
});

const importSaveAndCheckSourceSummary = async () => {
  renderWithFeedback(ImportCard, { open: true });
  const input = screen.getByLabelText("Choose save files to import");
  const files = [buildSavFile({ player: { items_acquired: [] } })];

  await fireEvent.change(input, { target: { files } });
  await waitFor(() => {
    expect(screen.getByRole("status")).toHaveTextContent("Import completed.");
  });

  expect(screen.getByText("Imported from game-1315159680-autosave.sav")).toBeInTheDocument();
  expect(screen.getByText("Imported from game-1315159680-autosave.sav")).not.toBeVisible();
  expect(screen.getByRole("link", { name: "See what’s left" })).toBeVisible();

  return { files, input };
};

describe("save import import history & summaries", () => {
  beforeEach(setUp);

  it("shows persisted import history and preserves it after an unsuccessful import", async () => {
    const metadata = {
      farmName: "Fern",
      identity: {
        creationVersion: { major: 0, minor: 11, patch: 7, pre: null },
        saveNumber: "123456",
      },
      importedAt: Date.now() - 120_000,
      playerName: "Ada",
    };
    await userState.mergeFromSave({}, { metadata });
    renderWithFeedback(ImportCard, { open: true });

    expect(screen.getByTestId("last-import")).toHaveTextContent("Save #123456 · Created in 0.11.7");
    expect(screen.getByTestId("last-import")).toHaveTextContent("Last imported 2 minutes ago");

    await fireEvent.change(screen.getByLabelText("Choose save files to import"), {
      target: { files: [new File(["{"], "player.json")] },
    });
    await screen.findByRole("alert");

    expect(userState.state.lastImport).toStrictEqual(metadata);
  });

  it("announces no new data on a repeated import after a successful source-file summary", async () => {
    const { files, input } = await importSaveAndCheckSourceSummary();

    expect(screen.queryByRole("alert")).toBeNull();

    await fireEvent.change(input, { target: { files } });
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("No new data to import");
    });

    expect(screen.getByText("No new data to import", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a successful source-file summary and warning count", async () => {
    await importFiles([
      buildSavFile({
        player: { items_acquired: ["animated_waterfall_v2"], perks: ["unknown_perk"] },
      }),
    ]);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Import completed.");
    });

    expect(screen.getByText("Imported from game-1315159680-autosave.sav")).toBeInTheDocument();
    expect(screen.getByText("1 warnings", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("save import provenance, warnings, & file errors", () => {
  beforeEach(setUp);

  it("records what the save adds with the save's playtime", async () => {
    const [cosmeticId] = recordKeys(trackerData.cosmetics);

    await importFiles([
      buildSavFile({ header: { playtime: 3600.25 }, player: { cosmetic_unlocks: [cosmeticId] } }),
    ]);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Import completed.");
    });

    expect(userState.lastSavePlaytime).toBe(3600.25);
    expect(userState.provenanceOf(`cosmetics/${cosmeticId}`)).toStrictEqual({
      playtime: 3600.25,
      source: "save",
    });
  });

  it("renders repeated warnings from the same save", async () => {
    const [cosmeticId] = recordKeys(trackerData.cosmetics);
    await importFiles([
      buildSavFile({
        player: { cosmetic_unlocks: [cosmeticId, "not_a_cosmetic", "not_a_cosmetic"] },
      }),
    ]);

    await expect(
      screen.findAllByText("player.cosmetic_unlocks: unrecognized ID not_a_cosmetic; skipped"),
    ).resolves.toHaveLength(2);
    expect(userState.state.progress.cosmetics.has(cosmeticId)).toBe(true);
  });

  it.each([
    { entry: "picker", submit: importFiles },
    { entry: "drop", submit: dropFiles },
  ])("rejects extracted JSON through the $entry", async ({ submit }) => {
    const before = userState.exportBackup();
    const files = [new File(['{"items_acquired":["turnip"]}'], "player.json")];
    await submit(files);

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(/^Choose a \.sav file\.$/u);
    expect(userState.exportBackup()).toBe(before);
  });

  it("offers autosave guidance for an unreadable .sav and preserves tracker state", async () => {
    enableSpoilers();
    const before = userState.exportBackup();

    await importFiles([new File([new Uint8Array([1, 2, 3, 4])], "broken.sav")]);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Hmm, we can’t read this as a Fields of Mistria save. It might be damaged, or a different file. Try the newest file that ends in “autosave”.",
      );
    });

    expect(userState.exportBackup()).toBe(before);
  });
});

describe("save import atomicity", () => {
  beforeEach(setUp);

  it.each([
    {
      load: () => {
        userState.loadFromStorage();
      },
      timing: "when already loaded",
    },
    { load: () => {}, timing: "when found during import" },
  ])("asks the player to update when newer data blocks import $timing", async ({ load }) => {
    const newer = JSON.stringify({
      progress: { renown: 17 },
      version: CURRENT_SERIALIZATION_VERSION + 1,
    });
    const quarantine = localStorage.getItem(QUARANTINE_STORAGE_KEY);
    localStorage.setItem(PROGRESS_STORAGE_KEY, newer);
    load();

    await importFiles([buildSavFile({ player: { items_acquired: ["turnip"] } })]);

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "Your progress is safe! A newer version of the field guide saved it, so reload this page to get the latest update.",
    );
    expect(localStorage.getItem(PROGRESS_STORAGE_KEY)).toBe(newer);
    expect(localStorage.getItem(QUARANTINE_STORAGE_KEY)).toBe(quarantine);
    expect(userState.state.progress.almanac.size).toBe(0);
  });

  it("rejects an oversized save before reading it and preserves tracker state", async () => {
    enableSpoilers();
    const before = userState.exportBackup();
    const file = new File([], "oversized.sav");
    Object.defineProperty(file, "size", { value: MAX_COMPRESSED_SIZE + 1 });
    const arrayBuffer = vi.spyOn(file, "arrayBuffer");

    await importFiles([file]);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Mamma mia, that’s a big file. This app can only read save files up to 8 MB, and that file is 8 MB. Maybe double-check you picked the right one?",
      );
    });

    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(userState.exportBackup()).toBe(before);
  });
});

describe("save import file picker", () => {
  beforeEach(setUp);

  it("filters the picker to save files on desktop", () => {
    renderWithFeedback(ImportCard, { open: true });

    expect(screen.getByLabelText("Choose save files to import")).toHaveAttribute("accept", ".sav");
  });

  it("drops the accept filter on iPadOS, which reports a desktop Mac user agent", async () => {
    vi.stubGlobal("navigator", {
      maxTouchPoints: 5,
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    });
    renderWithFeedback(ImportCard, { open: true });
    await waitFor(() => {
      expect(screen.getByLabelText("Choose save files to import")).not.toHaveAttribute("accept");
    });
  });

  it("still shows the import error for a file that is not a save", async () => {
    vi.stubGlobal("navigator", {
      maxTouchPoints: 5,
      platform: "iPhone",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    });
    await importFiles([new File(["not a save"], "photo.png")]);

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(".sav");
  });

  it("shows the picker hint on iOS only", async () => {
    const { unmount } = renderWithFeedback(ImportCard, { open: true });

    expect(screen.queryByTestId("ios-picker-hint")).toBeNull();

    unmount();

    vi.stubGlobal("navigator", {
      maxTouchPoints: 5,
      platform: "iPhone",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    });
    renderWithFeedback(ImportCard, { open: true });

    await expect(screen.findByTestId("ios-picker-hint")).resolves.toHaveTextContent(".sav");
  });
});
