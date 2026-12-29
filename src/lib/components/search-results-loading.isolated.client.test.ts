import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import SearchResults from "#lib/components/search-results.svelte";
import { NAME_CHUNKS } from "#lib/data/names.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";

/**
 * The setup preloads English and Japanese; this suite also needs French data after its mocked
 * loads resolve. Stubbing the loading entry points lets tests hold them open and observe the gate.
 */
const names = vi.hoisted(() => ({
  hasNames: vi.fn<() => boolean>(() => false),
  loadNames: vi.fn<() => Promise<void>>(),
}));

vi.mock(import("#lib/data/names.js"), async (importOriginal) => {
  const original = await importOriginal();
  await original.loadNames("fr", original.NAME_CHUNKS);
  return { ...original, hasNames: names.hasNames, loadNames: names.loadNames };
});

interface PendingLoad {
  reject: (error: Error) => void;
  resolve: () => void;
}

/** A `loadNames` whose every call stays open until the test settles it through `pending`. */
const holdLoads =
  (pending: PendingLoad[]): (() => Promise<void>) =>
  () => {
    const { promise, reject, resolve } = Promise.withResolvers<void>();
    pending.push({ reject, resolve });
    return promise;
  };

const holdInitialJapaneseNames = async () => {
  const pending: PendingLoad[] = [];
  names.loadNames.mockImplementation(holdLoads(pending));

  const view = renderWithFeedback(SearchResults, { locale: "ja", query: "カブ" });
  await waitFor(() => {
    expect(pending).toHaveLength(2);
  });
  const [firstJa] = pending;
  return { firstJa, pending, view };
};

const resolveReplacementNames = async (pending: PendingLoad[]) => {
  for (const { resolve } of pending.slice(2)) {
    resolve();
  }
  await waitFor(() => {
    expect(screen.queryByText("Loading search…")).not.toBeInTheDocument();
  });
};

const finishJapaneseNames = async () => {
  const pending: PendingLoad[] = [];
  names.loadNames.mockImplementation(holdLoads(pending));

  const view = renderWithFeedback(SearchResults, { locale: "ja", query: "カブ" });
  await waitFor(() => {
    expect(pending).toHaveLength(2);
  });
  for (const { resolve } of pending) {
    resolve();
  }
  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: /カブ/u }).length).toBeGreaterThan(0);
  });

  names.loadNames.mockClear();
  return { pending, view };
};

describe("<SearchResults> chunk loading", () => {
  afterEach(() => {
    names.hasNames.mockReset().mockReturnValue(false);
    names.loadNames.mockReset();
  });

  it("fetches every category for the locale and English on open, and searches once they land", async () => {
    const loaded = Promise.withResolvers<void>();
    names.loadNames.mockReturnValue(loaded.promise);

    renderWithFeedback(SearchResults, { locale: "ja", query: "カブ" });

    expect(screen.getByRole("status")).toHaveTextContent("Loading search…");

    await waitFor(() => {
      expect(names.loadNames).toHaveBeenCalledWith("ja", NAME_CHUNKS);
      expect(names.loadNames).toHaveBeenCalledWith("en", NAME_CHUNKS);
    });

    expect(screen.queryAllByRole("button", { name: /カブ/u })).toHaveLength(0);

    loaded.resolve();
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /カブ/u }).length).toBeGreaterThan(0);
    });
  });

  it("shows a retry action on failure, and recovers once the retry succeeds", async () => {
    names.loadNames.mockRejectedValueOnce(new Error("chunk fetch failed"));
    names.loadNames.mockRejectedValueOnce(new Error("chunk fetch failed"));
    names.loadNames.mockResolvedValue(undefined);

    renderWithFeedback(SearchResults, { locale: "ja", query: "カブ" });

    const alert = await screen.findByRole("alert");

    expect(alert).toHaveTextContent(
      "We couldn’t load search. Check that you’re online, then try again.",
    );

    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /カブ/u }).length).toBeGreaterThan(0);
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ignores a stale rejection once a locale change has superseded it", async () => {
    const { firstJa, pending, view } = await holdInitialJapaneseNames();

    // A locale change before the first attempt settles must cancel it: its eventual rejection
    // must not surface an error for the load that superseded it.
    await view.rerender({ locale: "fr", query: "カブ" });
    await waitFor(() => {
      expect(pending).toHaveLength(4);
    });
    firstJa.reject(new Error("stale rejection"));
    await Promise.resolve();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await resolveReplacementNames(pending);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reloads names when the locale changes", async () => {
    const { pending, view } = await finishJapaneseNames();
    await view.rerender({ locale: "fr", query: "カブ" });

    expect(screen.getByRole("status")).toHaveTextContent("Loading search…");
    expect(names.loadNames).toHaveBeenCalledWith("fr", NAME_CHUNKS);
    expect(names.loadNames).toHaveBeenCalledWith("en", NAME_CHUNKS);

    for (const { resolve } of pending.slice(2)) {
      resolve();
    }
    await waitFor(() => {
      expect(screen.queryByText("Loading search…")).not.toBeInTheDocument();
    });
  });
});
