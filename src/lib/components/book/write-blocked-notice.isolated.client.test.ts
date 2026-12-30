import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PersistenceFailureKind, userState } from "#lib/stores/user-state.svelte.js";

const failure = vi.hoisted(() => ({ failed: true, kind: "newer-data" as PersistenceFailureKind }));

vi.mock(import("#lib/stores/user-state.svelte.js"), () => ({
  userState: {
    get persistenceFailed() {
      return failure.failed;
    },
    get persistenceFailureKind() {
      return failure.kind;
    },
  } as unknown as typeof userState,
}));

const { default: WriteBlockedNotice } = await import("./write-blocked-notice.svelte");

const show = (kind: PersistenceFailureKind): void => {
  failure.kind = kind;
  render(WriteBlockedNotice);
};

const cleanUp = () => {
  cleanup();
  failure.failed = true;
};

describe("writeBlockedNotice", () => {
  afterEach(cleanUp);

  it("holds newer data at the top of the page, with a way to reload", () => {
    show("newer-data");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your progress is safe! A newer version of the field guide saved it, so reload this page to get the latest update.",
    );
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("explains a load the browser refused, & offers a reload", () => {
    show("load-blocked");

    expect(screen.getByRole("alert")).toHaveTextContent("We can’t reach your saved progress");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("sends unreadable data to Data, where it can be downloaded", () => {
    show("unreadable");

    expect(screen.getByRole("link", { name: "Data management" })).toHaveAttribute(
      "href",
      "/en/data",
    );
  });

  it("stays out of the way of a failed save, which is a toast", () => {
    show("unavailable");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows nothing while storage is healthy", () => {
    failure.failed = false;
    show("newer-data");

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
