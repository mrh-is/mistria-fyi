import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Mutable } from "#lib/utils/mutable.js";

import { createRequirementContext } from "../parse/requirements.js";
import { makeFiddle, stubLocalizer } from "../test-helpers.js";
import { buildCutsceneQuestMap } from "./cutscene-quest-map.js";
import { extractMount } from "./mount.js";

const MOUNT_VARIANTS = {
  brown: { name: "Brown", tier: 1 },
  giant_chicken_gold: { acquirable: false, name: "Big Chicken Gold" },
  giant_chicken_white: { acquirable: false, name: "Big Chicken" },
  mistmare: { acquirable: false, name: "Mistmare" },
};

const MOUNT_MENU = {
  name: "Mistmare",
  tier_1: [
    { essence: 200, icon: "spr_horsepower", perk: "horsepower" },
    { essence: 190, icon: "spr_harvest_horse", perk: "harvest_horse" },
  ],
};

const mountMenu = (fiddle: ReturnType<typeof makeMountFiddle>): Record<string, unknown> => {
  const ui = fiddle.ui as { skill_menu: { mount: Record<string, unknown> } };
  return ui.skill_menu.mount;
};

const makeMountFiddle = (variants: Record<string, Record<string, unknown>> = MOUNT_VARIANTS) =>
  makeFiddle({
    cutscenes: {
      find_the_weathervane: {
        quest_to_start: "find_the_weathervane",
        requirements: { seen_cutscene: "find_the_weathervane_setup" },
      },
      find_the_weathervane_setup: {},
    },
    misc_local: {
      giant_chicken_gold: "Big Gold Chicken",
      giant_chicken_white: "Big White Chicken",
      mistmare: "Mistmare",
    },
    perks: {
      harvest_horse: { name: "Harvest Horse" },
      horsepower: { name: "Horsepower" },
      mining_1: { name: "Mining I" },
    },
    quests: { story_quests: { find_the_weathervane: {} } },
    ranching: { animals: { horse: { core: { name: "Horse" }, variants } } },
    requirements: { repaired_horse_statue: { seen_cutscene: "find_the_weathervane_setup" } },
    ui: { skill_menu: { mount: structuredClone(MOUNT_MENU) } },
  });

const extract = (fiddle: ReturnType<typeof makeMountFiddle>) => {
  const context = createRequirementContext(
    fiddle.requirements as Record<string, unknown>,
    buildCutsceneQuestMap(fiddle),
  );
  return extractMount(fiddle, stubLocalizer(), {
    requirementContext: context,
    skillPerkIds: new Set(["mining_1"]),
  });
};

describe("extractMount: appearances", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("emits each unacquirable horse variant as a mount appearance", () => {
    const { localeNames, mount } = extract(makeMountFiddle());

    expect(mount.appearances).toStrictEqual({
      giant_chicken_gold: {
        sources: [{ type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" }],
      },
      giant_chicken_white: {
        sources: [{ type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" }],
      },
      mistmare: {
        sources: [{ cost: 100, questId: "find_the_weathervane", type: "horse_statue" }],
      },
    });
    expect(localeNames.en).toStrictEqual({
      giant_chicken_gold: "Big Gold Chicken",
      giant_chicken_white: "Big White Chicken",
      mistmare: "Mistmare",
    });
  });

  it("throws on an unreviewed unacquirable horse variant", () => {
    const fiddle = makeMountFiddle({
      ...MOUNT_VARIANTS,
      giant_duck: { acquirable: false, name: "Big Duck" },
    });

    expect(() => extract(fiddle)).toThrow('Unreviewed mount appearance "giant_duck"');
  });

  it("throws when the Horse Statue's requirement doesn't lead to a quest", () => {
    const fiddle = makeMountFiddle();
    (fiddle as Mutable<typeof fiddle>).requirements = {
      repaired_horse_statue: { seen_cutscene: "unmapped_scene" },
    };

    expect(() => extract(fiddle)).toThrow('Expected "repaired_horse_statue" to resolve');
  });

  it("throws when misc_local has no name for an appearance", () => {
    const fiddle = makeMountFiddle();
    delete (fiddle.misc_local as Record<string, unknown>).mistmare;

    expect(() => extract(fiddle)).toThrow(
      "Expected nonempty string for mount.appearances.mistmare",
    );
  });
});

describe("extractMount: Mistmare perks", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("emits each Mistmare perk with its essence cost, bought once the player has the Mistmare", () => {
    const { mount, perkLocaleNames } = extract(makeMountFiddle());

    expect(mount.perks).toStrictEqual({
      harvest_horse: {
        sources: [{ cost: 190, mountAppearanceId: "mistmare", type: "horse_statue" }],
      },
      horsepower: {
        sources: [{ cost: 200, mountAppearanceId: "mistmare", type: "horse_statue" }],
      },
    });
    expect(perkLocaleNames.en).toStrictEqual({
      harvest_horse: "Harvest Horse",
      horsepower: "Horsepower",
    });
  });

  it("localizes perk names from the perks table", () => {
    const localizer = stubLocalizer();
    const fiddle = makeMountFiddle();
    const context = createRequirementContext(
      fiddle.requirements as Record<string, unknown>,
      buildCutsceneQuestMap(fiddle),
    );
    extractMount(fiddle, localizer, { requirementContext: context, skillPerkIds: new Set() });

    expect(localizer.localizeField).toHaveBeenCalledWith(
      expect.objectContaining({ category: "perks", field: "name", id: "horsepower" }),
    );
  });

  it("throws when the mount skill menu is missing", () => {
    const fiddle = makeMountFiddle();
    (fiddle as Mutable<typeof fiddle>).ui = { skill_menu: {} };

    expect(() => extract(fiddle)).toThrow("ui/skill_menu/mount.toml");
  });

  it("throws when the mount skill menu has a tier beyond the first", () => {
    const fiddle = makeMountFiddle();
    mountMenu(fiddle).tier_2 = [{ essence: 300, perk: "horsepower" }];

    expect(() => extract(fiddle)).toThrow('Unreviewed mount perk tier "tier_2"');
  });

  it("throws when a mount perk has no essence cost", () => {
    const fiddle = makeMountFiddle();
    mountMenu(fiddle).tier_1 = [{ perk: "horsepower" }];

    expect(() => extract(fiddle)).toThrow("mount.perks.horsepower");
  });

  it("throws when the mount menu lists a perk twice", () => {
    const fiddle = makeMountFiddle();
    mountMenu(fiddle).tier_1 = [
      { essence: 200, perk: "horsepower" },
      { essence: 210, perk: "horsepower" },
    ];

    expect(() => extract(fiddle)).toThrow('Duplicate mount perk "horsepower"');
  });

  it("throws when a mount perk shares its ID with a skill perk", () => {
    const fiddle = makeMountFiddle();
    mountMenu(fiddle).tier_1 = [{ essence: 200, perk: "mining_1" }];

    expect(() => extract(fiddle)).toThrow('Mount perk "mining_1" is also a skill perk');
  });

  it("throws when no appearance comes from the Horse Statue to sell its perks", () => {
    const { mistmare: _mistmare, ...variants } = MOUNT_VARIANTS;

    expect(() => extract(makeMountFiddle(variants))).toThrow(
      "Expected exactly one Horse Statue mount appearance",
    );
  });

  it("throws when a mount perk has no name in the perks table", () => {
    const fiddle = makeMountFiddle();
    mountMenu(fiddle).tier_1 = [{ essence: 205, perk: "nice_ride" }];

    expect(() => extract(fiddle)).toThrow("mount.perks.nice_ride");
  });
});
