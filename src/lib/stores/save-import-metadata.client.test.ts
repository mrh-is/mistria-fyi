import { describe, expect, it } from "vitest";

import { requireKind } from "#lib/test-utils/require-kind.js";

import { userState } from "./user-state.svelte.js";

const metadata = {
  farmName: "Fern",
  identity: { creationVersion: null, saveNumber: "123" },
  importedAt: 1_792_531_800_000,
  playerName: "Ada",
};

const importTrackedFarm = async (trackedNumber: null | string, incomingNumber: null | string) => {
  const creationVersion = { major: 1, minor: 0, patch: 8, pre: null };
  const tracked = { ...metadata, identity: { creationVersion, saveNumber: trackedNumber } };
  const incoming = {
    ...metadata,
    farmName: "Moss",
    identity: { creationVersion: { ...creationVersion, patch: 9 }, saveNumber: incomingNumber },
  };

  await expect(
    userState.mergeFromSave({ renown: 7 }, { metadata: tracked }),
  ).resolves.toMatchObject({ kind: "applied" });

  return { incoming, tracked };
};

describe("manual import metadata", () => {
  it("travels in backups, restores, and survives progress-only merges", async () => {
    await userState.mergeFromSave({}, { metadata });
    const backup = userState.exportBackup();
    userState.resetAll();

    expect(userState.restoreBackup(backup)).toStrictEqual({ ok: true });

    await userState.mergeFromSave({ renown: 4 });

    expect(userState.state.lastImport).toStrictEqual(metadata);
    expect(userState.state.progress.renown).toBe(4);
  });

  it("updates the display on a rename while keeping the stable identity", async () => {
    await userState.mergeFromSave({}, { metadata });
    await userState.mergeFromSave(
      {},
      {
        metadata: {
          ...metadata,
          farmName: "Moss",
          importedAt: metadata.importedAt + 60_000,
          playerName: "Bea",
        },
      },
    );

    expect(userState.state.lastImport).toMatchObject({
      farmName: "Moss",
      identity: metadata.identity,
      playerName: "Bea",
    });
  });

  it("clears import history when progress is reset", async () => {
    await userState.mergeFromSave({}, { metadata });
    userState.resetProgress();

    expect(userState.state.lastImport).toBeNull();
  });

  it("keeps the known farm identity when a renamed save has no save number", async () => {
    await userState.mergeFromSave({}, { metadata });
    const renamed = {
      ...metadata,
      identity: { creationVersion: null, saveNumber: null },
      importedAt: metadata.importedAt + 60_000,
    };
    const prompt = await userState.mergeFromSave({ mineFloor: 10 }, { metadata: renamed });
    const farmPrompt = requireKind(prompt, "ask");
    const outcome = await userState.mergeFromSave(
      { mineFloor: 10 },
      { confirmedFarm: farmPrompt.farm, metadata: renamed },
    );

    expect(outcome.kind).toBe("applied");
    expect(userState.state.lastImport).toStrictEqual({ ...renamed, identity: metadata.identity });
  });

  it("does not attach a renamed save’s creation version to a newly identified farm", async () => {
    await userState.mergeFromSave(
      {},
      {
        metadata: {
          ...metadata,
          identity: {
            creationVersion: { major: 1, minor: 0, patch: 8, pre: null },
            saveNumber: null,
          },
        },
      },
    );
    await userState.mergeFromSave({}, { metadata });

    expect(userState.state.lastImport).toStrictEqual(metadata);

    const identified = {
      ...metadata,
      identity: {
        ...metadata.identity,
        creationVersion: { major: 1, minor: 0, patch: 4, pre: null },
      },
    };
    const outcome = await userState.mergeFromSave({}, { metadata: identified });

    expect(outcome.kind).toBe("applied");
  });

  it.each([
    { incomingNumber: null, retained: "incoming", trackedNumber: null },
    { incomingNumber: null, retained: "tracked", trackedNumber: "123" },
    { incomingNumber: "456", retained: "incoming", trackedNumber: null },
  ] as const)(
    "asks when creation versions differ with an unnumbered farm ($trackedNumber, $incomingNumber)",
    async ({ incomingNumber, retained, trackedNumber }) => {
      const { incoming, tracked } = await importTrackedFarm(trackedNumber, incomingNumber);
      const before = userState.exportBackup();
      const prompt = await userState.mergeFromSave({ mineFloor: 10 }, { metadata: incoming });

      expect(prompt).toMatchObject({ kind: "ask", reason: "different" });
      expect(userState.exportBackup()).toBe(before);

      await expect(
        userState.mergeFromSave(
          { mineFloor: 10 },
          { confirmedFarm: requireKind(prompt, "ask").farm, metadata: incoming },
        ),
      ).resolves.toMatchObject({ kind: "applied" });
      expect(userState.state.progress).toMatchObject({ mineFloor: 10, renown: 7 });
      expect(userState.state.lastImport).toStrictEqual({
        ...incoming,
        identity: { incoming: incoming.identity, tracked: tracked.identity }[retained],
      });
    },
  );
});
