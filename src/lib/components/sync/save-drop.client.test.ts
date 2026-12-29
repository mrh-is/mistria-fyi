import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import type { SaveSource } from "#lib/sync/save-source.js";

import FindSaveStep from "../../../routes/sync/find-save-step.svelte";
import SaveDrop from "./save-drop.svelte";

const FILE = new File(["save"], "game-1-autosave.sav");

/** A clipboard or drag payload, as a browser hands it over during the event. */
const transfer = ({ handle, kind = "file" }: { handle?: object; kind?: string } = {}) => {
  const item = {
    getAsFile: () => (kind === "file" ? FILE : null),
    kind,
    ...(handle ? { getAsFileSystemHandle: () => Promise.resolve(handle) } : {}),
  };
  return { files: kind === "file" ? [FILE] : [], items: [item] };
};

const paste = (payload: unknown, target: EventTarget = document.body): boolean => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: payload });
  return target.dispatchEvent(event);
};

/** Makes this browser one with file handles, or one without, like Firefox. */
const givesHandles = (gives: boolean): void => {
  vi.stubGlobal("DataTransferItem", {
    prototype: gives ? { getAsFileSystemHandle: vi.fn<() => void>() } : {},
  });
};

const renderDrop = (
  options: { platform?: "linux" | "mac" | "windows" } = {},
  onsource = vi.fn<(source: SaveSource) => Promise<void>>(() => Promise.resolve()),
) => {
  render(SaveDrop, { label: "Drop it here", onsource, platform: "windows", ...options });
  return onsource;
};

const renderCopyAndDropStep = () => {
  vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  render(FindSaveStep, { onread: vi.fn<() => void>() });
  const box = screen.getByRole("group");
  const copyHalf = screen.getByRole("button", { name: "Copy" }).closest(".find__half");
  const dropHalf = box.closest(".find__half");
  return { box, copyHalf, dropHalf };
};

const expectCopyGuidanceBeforeCopying = (
  box: HTMLElement,
  copyHalf: Element | null,
  dropHalf: Element | null,
) => {
  expect(copyHalf).toHaveClass("find__half--active");
  expect(dropHalf).not.toHaveClass("find__half--active");
  expect(box).not.toHaveClass("save-drop--emphasized");
  expect(box).not.toHaveAttribute("aria-disabled");
  expect(box).toHaveAccessibleName("When you’ve found your autosave, drop it here.");
};

const copySavePath = async (dropHalf: Element | null) => {
  await fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await waitFor(() => {
    expect(dropHalf).toHaveClass("find__half--active");
  });
};

const copySelectedSavePath = async () => {
  const path = screen.getByText(/%LOCALAPPDATA%/u);
  const selection = document.getSelection();
  const range = document.createRange();
  range.selectNodeContents(path);
  selection?.removeAllRanges();
  selection?.addRange(range);
  await fireEvent.copy(document);
  return selection;
};

describe("dropping", () => {
  it("hands over a real handle when the browser gives one", async () => {
    const onsource = renderDrop();
    const handle = { kind: "file" };
    await fireEvent.drop(screen.getByRole("group", { name: "Drop it here" }), {
      dataTransfer: transfer({ handle }),
    });
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledWith({ handle, kind: "handle" });
    });
  });

  it("falls back to the file without one", async () => {
    const onsource = renderDrop();
    await fireEvent.drop(screen.getByRole("group", { name: "Drop it here" }), {
      dataTransfer: transfer(),
    });
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledWith({ file: FILE, kind: "file" });
    });
  });

  it("guides toward copying first, then emphasizes the drop box without disabling it", async () => {
    const { box, copyHalf, dropHalf } = renderCopyAndDropStep();
    expectCopyGuidanceBeforeCopying(box, copyHalf, dropHalf);
    await copySavePath(dropHalf);

    expect(copyHalf).not.toHaveClass("find__half--active");
    expect(box).toHaveClass("save-drop--emphasized");
    expect(box).not.toHaveAttribute("aria-disabled");
    expect(box).toHaveAccessibleName("Drop your autosave here");
  });

  it("also advances the guidance when the path is copied by hand", async () => {
    render(FindSaveStep, { onread: vi.fn<() => void>() });
    const selection = await copySelectedSavePath();

    expect(screen.getByRole("group")).toHaveClass("save-drop--emphasized");
    expect(screen.getByRole("button", { name: "Copied!" })).toBeVisible();

    selection?.removeAllRanges();
  });

  it.each([
    ["Mac", "~/Library/Application Support/FieldsOfMistria/saves"],
    [
      "Mac, with CrossOver",
      "~/Library/Application Support/CrossOver/Bottles/Steam/drive_c/users/crossover/AppData/Local/FieldsOfMistria/saves",
    ],
  ])("shows the save folder & Finder steps for “%s”", async (name, folder) => {
    render(FindSaveStep, { onread: vi.fn<() => void>() });
    await fireEvent.click(screen.getByRole("button", { name: /On Linux, Steam Deck, or a Mac/u }));
    await fireEvent.click(screen.getByRole("radio", { name }));

    expect(screen.getAllByRole("radio", { checked: true })).toStrictEqual([
      screen.getByRole("radio", { name }),
    ]);
    expect(screen.getByText(folder)).toBeVisible();
    expect(screen.getByText(/Now open Finder, press Shift-Command-G/u)).toBeVisible();
  });

  it("reads a file dropped before copying the path", async () => {
    const onread = vi.fn<() => void>();
    render(FindSaveStep, { onread });
    await fireEvent.drop(screen.getByRole("group"), { dataTransfer: transfer() });

    // This fixture isn't a save: reaching the reader's error proves Copy didn't gate delivery.
    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "Hmm, we couldn’t read that one. Pick the newest file that ends in “autosave”.",
    );
    expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
    expect(onread).not.toHaveBeenCalled();
  });

  it("accepts a file immediately", async () => {
    const onsource = renderDrop();
    const box = screen.getByRole("group", { name: "Drop it here" });

    expect(box).not.toHaveAttribute("aria-disabled");
    expect(box).toHaveTextContent("Drop it here");

    await fireEvent.drop(box, { dataTransfer: transfer() });
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledTimes(1);
    });
  });

  it("says when it couldn't read that file, & lets the player try another", async () => {
    const onsource = vi.fn<() => Promise<never>>(() => Promise.reject(new Error("Not a save")));
    renderDrop({}, onsource);
    await fireEvent.drop(screen.getByRole("group", { name: "Drop it here" }), {
      dataTransfer: transfer(),
    });

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "Hmm, we couldn’t read that one. Pick the newest file that ends in “autosave”.",
    );
  });
});

describe("pasting", () => {
  it("counts anywhere outside a text field, & the drop box takes focus", async () => {
    const onsource = renderDrop();
    const handle = { kind: "file" };
    paste(transfer({ handle }));
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledWith({ handle, kind: "handle" });
    });

    expect(screen.getByRole("group", { name: "Drop it here" })).toHaveFocus();
  });

  it("treats a paste that gives only a file like a file chosen in Firefox", async () => {
    const onsource = renderDrop();
    paste(transfer());
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledWith({ file: FILE, kind: "file" });
    });
  });

  it("leaves a text field's paste alone", async () => {
    const onsource = renderDrop();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();

    expect(paste(transfer(), field)).toBe(true);

    await tick();

    expect(onsource).not.toHaveBeenCalled();

    field.remove();
  });

  it("ignores a paste with no file in it, like the folder path", async () => {
    const onsource = renderDrop();

    expect(paste(transfer({ kind: "string" }))).toBe(true);

    await tick();

    expect(onsource).not.toHaveBeenCalled();
  });

  it("leaves a paste to the open panel's box when this one sits behind it", async () => {
    const page = document.createElement("div");
    page.setAttribute("inert", "");
    document.body.append(page);
    const behind = vi.fn<(source: SaveSource) => Promise<void>>(() => Promise.resolve());
    render(SaveDrop, {
      props: { label: "Behind", onsource: behind, platform: "windows" },
      target: page,
    });
    const inPanel = renderDrop();
    paste(transfer());
    await waitFor(() => {
      expect(inPanel).toHaveBeenCalledTimes(1);
    });

    expect(behind).not.toHaveBeenCalled();

    page.remove();
  });

  it("keeps its ids apart with two drop boxes on the page", async () => {
    render(SaveDrop, { label: "One", onsource: vi.fn<() => Promise<void>>(), platform: "windows" });
    render(SaveDrop, { label: "Two", onsource: vi.fn<() => Promise<void>>(), platform: "windows" });
    const [first, second] = screen.getAllByRole("button", { name: "Can’t drag?" });
    await fireEvent.click(first);
    await fireEvent.click(second);
    const described = ["One", "Two"].map((name) =>
      screen.getByRole("group", { name }).getAttribute("aria-describedby"),
    );

    expect(new Set(described).size).toBe(2);
  });

  it("takes a paste once with two drop boxes on the page", async () => {
    const first = renderDrop();
    const second = renderDrop();
    paste(transfer());
    await waitFor(() => {
      expect(first.mock.calls.length + second.mock.calls.length).toBe(1);
    });
  });
});

describe("“Can’t drag?”", () => {
  it.each([
    ["windows", /in File Explorer and press Ctrl\+C/u],
    ["linux", /in your file manager and press Ctrl\+C/u],
    ["mac", /in Finder and press Command-C/u],
  ] as const)("explains pasting on %s where the browser gives handles", async (platform, body) => {
    givesHandles(true);
    renderDrop({ platform });
    await fireEvent.click(screen.getByRole("button", { name: "Can’t drag?" }));

    expect(screen.getByText(body)).toBeVisible();
    expect(screen.queryByText("Choose the save file")).toBeNull();

    await waitFor(() => {
      expect(screen.getByRole("group", { name: "Drop it here" })).toHaveFocus();
    });
  });

  it.each([
    ["windows", /into the File name box/u],
    ["linux", /press Ctrl\+L/u],
    ["mac", /press Shift-Command-G/u],
  ] as const)("offers the picker on %s where it doesn't", async (platform, body) => {
    givesHandles(false);
    const onsource = renderDrop({ platform });
    await fireEvent.click(screen.getByRole("button", { name: "Can’t drag?" }));

    expect(screen.getByText(body)).toBeVisible();

    const input = screen.getByLabelText("Choose the save file");
    await fireEvent.change(input, { target: { files: [FILE] } });
    await waitFor(() => {
      expect(onsource).toHaveBeenCalledWith({ file: FILE, kind: "file" });
    });
  });

  it("no longer mentions a Desktop copy", async () => {
    givesHandles(false);
    renderDrop();
    await fireEvent.click(screen.getByRole("button", { name: "Can’t drag?" }));

    expect(screen.queryByText(/Desktop|copy/iu)).toBeNull();
  });
});
