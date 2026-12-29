import { beforeEach, describe, expect, it } from "vitest";

import { userState } from "#lib/stores/user-state.svelte.js";
import type { VillagerId } from "#lib/types/tracker-data.js";

const ADELINE = "adeline" as VillagerId;
const BALOR = "balor" as VillagerId;
const CELINE = "celine" as VillagerId;

const mergeFromSave = async (...args: Parameters<typeof userState.mergeFromSave>) => {
  const outcome = await userState.mergeFromSave(...args);
  if (outcome.kind !== "applied") {
    throw new Error(`Import returned ${outcome.kind}`);
  }
  return outcome.result;
};

describe("marriage & child choices", () => {
  beforeEach(async () => {
    // Hand edits wait for a tracking lane; these tests record them straight away.
    await userState.startTrackingByHand();
  });

  it("records the setting as manual and its engagement cascade as inferred", () => {
    userState.setBreakUpsDisabled(true);
    userState.setVillagerRelationship(BALOR, "romantic");
    userState.setVillagerRelationship(ADELINE, "proposed");

    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("romantic");

    userState.setBreakUpsDisabled(false);

    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("platonic");
    expect(userState.provenanceOf("breakUpsDisabled")?.source).toBe("manual");
    expect(userState.provenanceOf("villagerRelationships/balor")?.source).toBe("inferred");

    userState.setBreakUpsDisabled(true);

    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("platonic");
  });

  it("corrects a prior cascade from a disabled-break-ups save", async () => {
    userState.setVillagerRelationship(BALOR, "romantic");
    userState.setVillagerRelationship(ADELINE, "married");

    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("platonic");

    const result = await mergeFromSave({
      breakUpsDisabled: true,
      villagerRelationships: { [ADELINE]: "married", [BALOR]: "romantic" },
    });

    expect(result.conflicts).toStrictEqual([]);
    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("romantic");
    expect(userState.state.progress.breakUpsDisabled).toBe(true);
  });

  it("silently applies an incoming marriage when no local spouse exists", async () => {
    userState.setVillagerRelationship(CELINE, "proposed");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "yes",
      villagerRelationships: { [ADELINE]: "married" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("platonic");
    expect(userState.state.progress.childChoice).toBe("yes");
    expect({
      childChoice: counts.childChoice,
      villagerRelationships: counts.villagerRelationships,
    }).toStrictEqual({
      childChoice: 1,
      villagerRelationships: 1,
    });
    expect(conflicts).toStrictEqual([]);
  });

  it("flags a same-spouse child-choice conflict and keeps the local choice", async () => {
    userState.setVillagerRelationship(ADELINE, "married");
    userState.setChildChoice("yes");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "no",
      villagerRelationships: { [ADELINE]: "married" },
    });

    expect(userState.state.progress.childChoice).toBe("yes");
    expect(counts.childChoice).toBe(0);
    expect(conflicts).toStrictEqual([
      {
        incomingChildChoice: "no",
        kind: "childChoice",
        localChildChoice: "yes",
        villagerId: ADELINE,
      },
    ]);
  });

  it("applies an undeclared-to-declared child choice silently for the existing spouse", async () => {
    userState.setVillagerRelationship(ADELINE, "married");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "yes",
      villagerRelationships: { [ADELINE]: "married" },
    });

    expect(userState.state.progress.childChoice).toBe("yes");
    expect(counts.childChoice).toBe(1);
    expect(conflicts).toStrictEqual([]);
  });

  it("no-ops when the incoming child choice is undeclared", async () => {
    userState.setVillagerRelationship(ADELINE, "married");
    userState.setChildChoice("yes");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "undeclared",
      villagerRelationships: { [ADELINE]: "married" },
    });

    expect(userState.state.progress.childChoice).toBe("yes");
    expect(counts.childChoice).toBe(0);
    expect(conflicts).toStrictEqual([]);
  });
});

describe("conflicting spouses & omitted villagers", () => {
  beforeEach(async () => {
    // Hand edits wait for a tracking lane; these tests record them straight away.
    await userState.startTrackingByHand();
  });

  it("treats a different incoming spouse as one household conflict and keeps the local marriage", async () => {
    userState.setVillagerRelationship(ADELINE, "married");
    userState.setChildChoice("yes");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "no",
      villagerRelationships: { [BALOR]: "married" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(userState.state.progress.villagerRelationships[BALOR]).toBeUndefined();
    expect(userState.state.progress.childChoice).toBe("yes");
    expect({
      childChoice: counts.childChoice,
      villagerRelationships: counts.villagerRelationships,
    }).toStrictEqual({
      childChoice: 0,
      villagerRelationships: 0,
    });
    expect(conflicts).toStrictEqual([
      { incomingVillagerId: BALOR, kind: "spouse", localVillagerId: ADELINE },
    ]);
  });

  it("flags a downgrade of the local spouse as a relationship conflict", async () => {
    userState.setVillagerRelationship(ADELINE, "married");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [ADELINE]: "romantic" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(counts.villagerRelationships).toBe(0);
    expect(conflicts).toStrictEqual([
      {
        incomingRelationship: "romantic",
        kind: "relationship",
        localRelationship: "married",
        villagerId: ADELINE,
      },
    ]);
  });

  it("no-ops for a villager omitted from the incoming data", async () => {
    userState.setBreakUpsDisabled(true);
    userState.setVillagerRelationship(BALOR, "proposed");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [CELINE]: "romantic" },
    });

    expect(userState.state.progress.villagerRelationships[BALOR]).toBe("proposed");
    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("romantic");
    expect(counts.villagerRelationships).toBe(1);
    expect(conflicts).toStrictEqual([]);
  });

  it("no-ops when the local spouse is omitted from the incoming data", async () => {
    userState.setVillagerRelationship(ADELINE, "married");
    userState.setChildChoice("yes");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [CELINE]: "platonic" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("platonic");
    expect(userState.state.progress.childChoice).toBe("yes");
    expect(counts.villagerRelationships).toBe(1);
    expect(conflicts).toStrictEqual([]);
  });

  it("ignores a child choice when neither side has a spouse", async () => {
    const { conflicts, counts } = await mergeFromSave({ childChoice: "yes" });

    expect(userState.state.progress.childChoice).toBe("undeclared");
    expect(counts.childChoice).toBe(0);
    expect(conflicts).toStrictEqual([]);
  });
});

describe("relationship branches & marriage cascades", () => {
  beforeEach(async () => {
    // Hand edits wait for a tracking lane; these tests record them straight away.
    await userState.startTrackingByHand();
  });

  it("applies a forward move within a branch silently when no spouse is involved", async () => {
    userState.setVillagerRelationship(CELINE, "romantic");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [CELINE]: "proposed" },
    });

    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("proposed");
    expect(counts.villagerRelationships).toBe(1);
    expect(conflicts).toStrictEqual([]);
  });

  it("flags a cross-branch move as a conflict without a spouse involved", async () => {
    userState.setVillagerRelationship(CELINE, "romantic");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [CELINE]: "platonic" },
    });

    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("romantic");
    expect(counts.villagerRelationships).toBe(0);
    expect(conflicts).toStrictEqual([
      {
        incomingRelationship: "platonic",
        kind: "relationship",
        localRelationship: "romantic",
        villagerId: CELINE,
      },
    ]);
  });

  it("never treats an incoming undecided relationship as a downgrade", async () => {
    userState.setVillagerRelationship(CELINE, "proposed");

    const { conflicts, counts } = await mergeFromSave({
      villagerRelationships: { [CELINE]: "undecided" },
    });

    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("proposed");
    expect(counts.villagerRelationships).toBe(0);
    expect(conflicts).toStrictEqual([]);
  });

  it("merges nonconflicting additive relationship data alongside other progress", async () => {
    const { conflicts, counts } = await mergeFromSave({
      renown: 5,
      villagerRelationships: { [CELINE]: "romantic" },
    });

    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("romantic");
    expect(userState.state.progress.renown).toBe(5);
    expect(counts.villagerRelationships).toBe(1);
    expect(counts.renown).toBe(5);
    expect(conflicts).toStrictEqual([]);
  });

  it("cascades a new marriage over a locally proposed villager, allowing that one downgrade", async () => {
    userState.setVillagerRelationship(CELINE, "proposed");

    const { conflicts } = await mergeFromSave({
      villagerRelationships: { [ADELINE]: "married" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("platonic");
    expect(conflicts).toStrictEqual([]);
  });

  it("does not falsely flag a conflict for a villager the marriage cascade will flatten anyway", async () => {
    userState.setVillagerRelationship(CELINE, "proposed");

    // The imported save already reports Celine as platonic, which the marriage cascade will apply.
    const { conflicts } = await mergeFromSave({
      villagerRelationships: { [ADELINE]: "married", [CELINE]: "platonic" },
    });

    expect(userState.state.progress.villagerRelationships[ADELINE]).toBe("married");
    expect(userState.state.progress.villagerRelationships[CELINE]).toBe("platonic");
    expect(conflicts).toStrictEqual([]);
  });

  it("never applies a child choice when the local spouse's marriage is itself disputed", async () => {
    userState.setVillagerRelationship(ADELINE, "married");

    const { conflicts, counts } = await mergeFromSave({
      childChoice: "yes",
      villagerRelationships: { [ADELINE]: "romantic" },
    });

    expect(userState.state.progress.childChoice).toBe("undeclared");
    expect(counts.childChoice).toBe(0);
    expect(conflicts).toStrictEqual([
      {
        incomingRelationship: "romantic",
        kind: "relationship",
        localRelationship: "married",
        villagerId: ADELINE,
      },
    ]);
  });
});
