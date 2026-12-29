import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import SpoilerGuardDialog from "#lib/components/spoiler-guard-dialog.svelte";
import { createSpoilerGuard } from "#lib/controllers/spoiler-guard.svelte.js";

describe("<SpoilerGuardDialog>", () => {
  it("renders nothing until the guard holds a condition", () => {
    const guard = createSpoilerGuard();
    render(SpoilerGuardDialog, { guard });

    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("opens for a guarded action & runs it on confirm", async () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>();
    render(SpoilerGuardDialog, { guard });

    guard.requestGuardedAction({ floor: 20, type: "mineFloor" }, action);
    await tick();

    expect(screen.getByRole("alertdialog")).not.toBeNull();
    expect(action).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: "YOLO (just this one thing)" }));

    expect(action).toHaveBeenCalledTimes(1);
  });
});
