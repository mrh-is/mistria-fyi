import { describe, expect, it } from "vitest";

import type { VillagerId, VillagerRelationship } from "#lib/types/tracker-data.js";

import { applyEngagementCascade, mergeHousehold } from "./household-merge.js";
import {
  getPartnerId,
  getSpouseId,
  isRomantic,
  relationshipPresentation,
} from "./relationships.js";

const rels = (
  obj: Record<string, VillagerRelationship>,
): Partial<Record<VillagerId, VillagerRelationship>> => obj;

// ─── getSpouseId ────────────────────────────────────────────────

describe(getSpouseId, () => {
  it("returns undefined when no Villager is married", () => {
    expect(getSpouseId({})).toBeUndefined();
  });

  it("returns undefined when all relationships are non-married", () => {
    expect(
      getSpouseId(rels({ adeline: "romantic", balor: "platonic", celine: "proposed" })),
    ).toBeUndefined();
  });

  it("returns the married Villager ID", () => {
    expect(getSpouseId(rels({ adeline: "married", balor: "platonic" }))).toBe("adeline");
  });
});

// ─── isRomantic ───────────────────────────────────────────────────

describe(isRomantic, () => {
  const relationships = rels({
    adeline: "romantic",
    balor: "proposed",
    caldarus: "married",
    celine: "platonic",
  });

  it("returns true for romantic", () => {
    expect(isRomantic(relationships, "adeline" as VillagerId)).toBe(true);
  });

  it("returns true for proposed", () => {
    expect(isRomantic(relationships, "balor" as VillagerId)).toBe(true);
  });

  it("returns true for married", () => {
    expect(isRomantic(relationships, "caldarus" as VillagerId)).toBe(true);
  });

  it("returns false for platonic", () => {
    expect(isRomantic(relationships, "celine" as VillagerId)).toBe(false);
  });

  it("returns false for undecided (absent)", () => {
    expect(isRomantic(relationships, "juniper" as VillagerId)).toBe(false);
  });
});

// ─── applyEngagementCascade ───────────────────────────────────────

describe(applyEngagementCascade, () => {
  it.each(["proposed", "married"] as const)(
    "ends other romances at %s without deciding missing paths",
    (partner) => {
      const input = rels({ adeline: partner, balor: "romantic", celine: "undecided" });
      applyEngagementCascade(input, false);

      expect(input).toStrictEqual({ adeline: partner, balor: "platonic", celine: "undecided" });
    },
  );

  it("preserves dating when break-ups are disabled", () => {
    const input = rels({ adeline: "married", balor: "romantic" });
    applyEngagementCascade(input, true);

    expect(input).toStrictEqual({ adeline: "married", balor: "romantic" });
  });

  it("prefers the spouse over a stale engagement", () => {
    expect(getPartnerId(rels({ adeline: "married", balor: "proposed" }))).toBe("adeline");
    expect(getPartnerId(rels({ balor: "proposed" }))).toBe("balor");
    expect(getPartnerId(rels({ balor: "romantic" }))).toBeUndefined();
  });
});

const villagerId = "adeline" as VillagerId;

const partnerFor = (relationship: VillagerRelationship): undefined | VillagerId =>
  relationship === "married" ? villagerId : undefined;

describe("relationshipPresentation: available actions", () => {
  it.each([
    [false, ["platonic"]],
    [true, ["platonic", "romantic"]],
  ])(
    "keeps undecided paths available with another partner (disabled=%s)",
    (breakUpsDisabled, actions) => {
      const presentation = relationshipPresentation({
        breakUpsDisabled,
        childChoice: "undeclared",
        level: 8,
        partnerVillager: "balor" as VillagerId,
        relationship: "undecided",
        villagerId,
      });

      expect(presentation.actions).toStrictEqual(actions);
      expect(presentation.status).toBe("path_not_chosen");
    },
  );

  it("omits the proposal warning with break-ups disabled", () => {
    expect(
      relationshipPresentation({
        breakUpsDisabled: true,
        childChoice: "undeclared",
        level: 10,
        partnerVillager: undefined,
        relationship: "romantic",
        villagerId,
      }),
    ).toMatchObject({ actions: ["proposed"], showsProposalWarning: false });
  });
});

describe("relationshipPresentation: relationship statuses", () => {
  it.each([
    {
      actions: [],
      childChoice: "undeclared",
      level: 0,
      relationship: "undecided",
      status: undefined,
    },
    {
      actions: [],
      childChoice: "undeclared",
      level: 7,
      relationship: "undecided",
      status: undefined,
    },
    {
      actions: ["platonic", "romantic"],
      childChoice: "undeclared",
      level: 8,
      relationship: "undecided",
      status: "path_not_chosen",
    },
    {
      actions: ["platonic", "romantic"],
      childChoice: "undeclared",
      level: 10,
      relationship: "undecided",
      status: "path_not_chosen",
    },
    {
      actions: [],
      childChoice: "undeclared",
      level: 10,
      relationship: "platonic",
      status: "best_friends",
    },
    {
      actions: [],
      childChoice: "undeclared",
      level: 9,
      relationship: "romantic",
      status: "dating",
    },
    {
      actions: ["proposed"],
      childChoice: "undeclared",
      level: 10,
      relationship: "romantic",
      status: "dating",
    },
    {
      actions: ["married"],
      childChoice: "undeclared",
      level: 10,
      relationship: "proposed",
      status: "engaged",
    },
    {
      actions: ["yes", "no"],
      childChoice: "undeclared",
      level: 10,
      relationship: "married",
      status: "married",
    },
    {
      actions: [],
      childChoice: "yes",
      level: 10,
      relationship: "married",
      status: "married_kids",
    },
    {
      actions: [],
      childChoice: "no",
      level: 10,
      relationship: "married",
      status: "married_child_free",
    },
  ] as const)(
    "projects $relationship at level $level with household choice $childChoice",
    ({ actions, childChoice, level, relationship, status }) => {
      const presentation = relationshipPresentation({
        breakUpsDisabled: false,
        childChoice,
        level,
        partnerVillager: partnerFor(relationship),
        relationship,
        villagerId,
      });

      expect(presentation.status).toBe(status);
      expect(presentation.actions).toStrictEqual(actions);
    },
  );
});

describe("relationshipPresentation: proposal & marriage constraints", () => {
  it("associates a warning with the proposal action", () => {
    const presentation = relationshipPresentation({
      breakUpsDisabled: false,
      childChoice: "undeclared",
      level: 10,
      partnerVillager: undefined,
      relationship: "romantic",
      villagerId,
    });

    expect(presentation.showsProposalWarning).toBe(true);
    expect(presentation.actions).toStrictEqual(["proposed"]);
  });

  it("closes romantic actions when another Villager is married", () => {
    expect(
      relationshipPresentation({
        breakUpsDisabled: false,
        childChoice: "undeclared",
        level: 10,
        partnerVillager: "celine" as VillagerId,
        relationship: "romantic",
        villagerId,
      }),
    ).toMatchObject({ actions: [], status: "dating" });
  });
});

// ─── mergeHousehold ───────────────────────────────────────────────

const ADELINE = "adeline" as VillagerId;

const BALOR = "balor" as VillagerId;

const CELINE = "celine" as VillagerId;

describe("mergeHousehold: break-ups & existing households", () => {
  it("preserves romances alongside a newly imported spouse when break-ups are disabled", () => {
    const result = mergeHousehold(
      {
        breakUpsDisabled: false,
        childChoice: "undeclared",
        villagerRelationships: rels({ balor: "romantic" }),
      },
      {
        breakUpsDisabled: true,
        villagerRelationships: rels({ adeline: "married", celine: "romantic" }),
      },
    );

    expect(result.villagerRelationships).toStrictEqual({
      adeline: "married",
      balor: "romantic",
      celine: "romantic",
    });
    expect(result.breakUpsDisabled).toBe(true);
    expect(result.counts.breakUpsDisabled).toBe(1);
    expect(result.conflicts).toStrictEqual([]);
  });

  it("repairs old cascades only when the imported setting corrects an existing partner's household", () => {
    const local = {
      breakUpsDisabled: false,
      childChoice: "undeclared" as const,
      villagerRelationships: rels({ adeline: "married", balor: "platonic" }),
    };
    const incoming = {
      breakUpsDisabled: true,
      villagerRelationships: rels({ adeline: "married", balor: "romantic" }),
    };

    expect(mergeHousehold(local, incoming)).toMatchObject({
      conflicts: [],
      villagerRelationships: { balor: "romantic" },
    });
    expect(mergeHousehold({ ...local, breakUpsDisabled: true }, incoming).conflicts).toHaveLength(
      1,
    );
    expect(local.villagerRelationships[BALOR]).toBe("platonic");
  });

  it("applies a setting-only import and cascades when break-ups are turned back on", () => {
    const result = mergeHousehold(
      {
        breakUpsDisabled: true,
        childChoice: "undeclared",
        villagerRelationships: rels({ adeline: "proposed", balor: "romantic" }),
      },
      { breakUpsDisabled: false },
    );

    expect(result.villagerRelationships).toStrictEqual({ adeline: "proposed", balor: "platonic" });
    expect(result.counts.breakUpsDisabled).toBe(1);
  });

  it("leaves the household unchanged when nothing comes in", () => {
    const local = {
      breakUpsDisabled: false,
      childChoice: "yes" as const,
      villagerRelationships: rels({ adeline: "married" }),
    };

    expect(mergeHousehold(local, {})).toStrictEqual({
      breakUpsDisabled: false,
      childChoice: "yes",
      conflicts: [],
      counts: { breakUpsDisabled: 0, childChoice: 0, villagerRelationships: 0 },
      villagerRelationships: { adeline: "married" },
    });
  });
});

describe("mergeHousehold: incoming spouses & relationship branches", () => {
  it("applies an incoming marriage and its child choice when no local spouse exists", () => {
    const result = mergeHousehold(
      {
        breakUpsDisabled: false,
        childChoice: "undeclared",
        villagerRelationships: rels({ celine: "proposed" }),
      },
      {
        breakUpsDisabled: false,
        childChoice: "no",
        villagerRelationships: rels({ adeline: "married" }),
      },
    );

    expect(result.villagerRelationships[ADELINE]).toBe("married");
    expect(result.villagerRelationships[CELINE]).toBe("platonic");
    expect(result.childChoice).toBe("no");
    expect(result.counts).toStrictEqual({
      breakUpsDisabled: 0,
      childChoice: 1,
      villagerRelationships: 1,
    });
    expect(result.conflicts).toStrictEqual([]);
  });

  it("reports one spouse conflict and skips the incoming child choice", () => {
    const result = mergeHousehold(
      {
        breakUpsDisabled: false,
        childChoice: "undeclared",
        villagerRelationships: rels({ adeline: "married" }),
      },
      {
        breakUpsDisabled: false,
        childChoice: "yes",
        villagerRelationships: rels({ balor: "married" }),
      },
    );

    expect(result.conflicts).toStrictEqual([
      { incomingVillagerId: BALOR, kind: "spouse", localVillagerId: ADELINE },
    ]);
    expect(result.villagerRelationships[ADELINE]).toBe("married");
    expect(result.childChoice).toBe("undeclared");
  });

  it("moves forward within a branch and flags a move between branches", () => {
    const result = mergeHousehold(
      {
        breakUpsDisabled: false,
        childChoice: "undeclared",
        villagerRelationships: rels({ adeline: "romantic", balor: "platonic" }),
      },
      { villagerRelationships: rels({ adeline: "proposed", balor: "romantic" }) },
    );

    expect(result.villagerRelationships).toStrictEqual({ adeline: "proposed", balor: "platonic" });
    expect(result.counts.villagerRelationships).toBe(1);
    expect(result.conflicts).toStrictEqual([
      {
        incomingRelationship: "romantic",
        kind: "relationship",
        localRelationship: "platonic",
        villagerId: BALOR,
      },
    ]);
  });

  it("does not mutate the local household", () => {
    const localRelationships = rels({ celine: "proposed" });

    mergeHousehold(
      {
        breakUpsDisabled: false,
        childChoice: "undeclared",
        villagerRelationships: localRelationships,
      },
      { villagerRelationships: rels({ adeline: "married" }) },
    );

    expect(localRelationships).toStrictEqual({ celine: "proposed" });
  });
});
