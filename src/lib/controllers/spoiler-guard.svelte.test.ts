import { afterEach, describe, expect, it, vi } from "vitest";

import { userState } from "#lib/stores/user-state.svelte.js";
import type { VillagerId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import { createSpoilerGuard } from "./spoiler-guard.svelte.js";

const FLOOR_CONDITION: VisibilityCondition = { floor: 12, type: "mineFloor" };

const resetProgress = () => {
  userState.resetAll();
};

describe(createSpoilerGuard, () => {
  afterEach(resetProgress);

  it("starts closed with no condition", () => {
    const guard = createSpoilerGuard();

    expect(guard.open).toBe(false);
    expect(guard.condition).toBeUndefined();
  });

  it("opens & holds the action without running it", () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>();

    guard.requestGuardedAction(FLOOR_CONDITION, action);

    expect(guard.open).toBe(true);
    expect(guard.condition).toStrictEqual(FLOOR_CONDITION);
    expect(action).not.toHaveBeenCalled();
  });

  it("treats an undefined condition as none", () => {
    const guard = createSpoilerGuard();

    guard.requestGuardedAction(undefined, vi.fn<() => void>());

    expect(guard.open).toBe(true);
    expect(guard.condition).toBeUndefined();
  });

  it("cancel drops the action & leaves progress untouched", () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>();
    guard.requestGuardedAction(FLOOR_CONDITION, action);

    guard.cancel();

    expect(action).not.toHaveBeenCalled();
    expect(guard.open).toBe(false);
    expect(guard.condition).toBeUndefined();
    expect(userState.state.progress.mineFloor).toBe(0);

    guard.proceed();

    expect(action).not.toHaveBeenCalled();
  });

  it("proceed runs the action once without changing progress", () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>();
    guard.requestGuardedAction(FLOOR_CONDITION, action);

    guard.proceed();
    guard.proceed();

    expect(action).toHaveBeenCalledTimes(1);
    expect(guard.open).toBe(false);
    expect(guard.condition).toBeUndefined();
    expect(userState.state.progress.mineFloor).toBe(0);
  });
});

describe("spoiler guard prerequisite recording", () => {
  afterEach(resetProgress);

  it("proceedAndRecordPrerequisites satisfies the condition, then runs the action", () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>(() => {
      expect(userState.state.progress.mineFloor).toBe(12);
    });
    guard.requestGuardedAction(FLOOR_CONDITION, action);

    guard.proceedAndRecordPrerequisites();

    expect(action).toHaveBeenCalledTimes(1);
    expect(userState.state.progress.mineFloor).toBe(12);
    expect(guard.open).toBe(false);
    expect(guard.condition).toBeUndefined();
  });

  it("applies level caps through store setters before running the action", () => {
    const guard = createSpoilerGuard();
    guard.requestGuardedAction({ level: 1_000_000, type: "renownLevel" }, () => {
      expect(userState.state.progress.renown).toBeLessThan(1_000_000);
    });
    guard.proceedAndRecordPrerequisites();
  });

  it("resets child choice when satisfying a new marriage", () => {
    const villagerId = "holt" as VillagerId;
    userState.setChildChoice("yes");
    const guard = createSpoilerGuard();
    guard.requestGuardedAction({ type: "married", villagerId }, vi.fn<() => void>());
    guard.proceedAndRecordPrerequisites();

    expect(userState.state.progress.villagerRelationships[villagerId]).toBe("married");
    expect(userState.state.progress.childChoice).toBe("undeclared");
  });

  it("records the prerequisites as inferred & the action it then runs as manual", () => {
    const villagerId = "holt" as VillagerId;
    userState.setChildChoice("yes");
    const guard = createSpoilerGuard();
    guard.requestGuardedAction({ type: "married", villagerId }, () => {
      userState.setRenown(3);
    });

    guard.proceedAndRecordPrerequisites();

    expect(userState.provenanceOf(`villagerRelationships/${villagerId}`)?.source).toBe("inferred");
    expect(userState.provenanceOf("childChoice")?.source).toBe("inferred");
    expect(userState.provenanceOf("renown")?.source).toBe("manual");
  });

  it("proceedAndRecordPrerequisites with no condition still runs the action", () => {
    const guard = createSpoilerGuard();
    const action = vi.fn<() => void>();
    guard.requestGuardedAction(undefined, action);

    guard.proceedAndRecordPrerequisites();

    expect(action).toHaveBeenCalledTimes(1);
    expect(userState.hasAnyProgress).toBe(false);
  });

  it("lets the dialog close itself by assigning open", () => {
    const guard = createSpoilerGuard();
    guard.requestGuardedAction(FLOOR_CONDITION, vi.fn<() => void>());

    guard.open = false;

    expect(guard.open).toBe(false);
  });
});
