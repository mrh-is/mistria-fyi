import plural from "#lib/i18n/catalogs/plural.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type {
  AvailabilityCondition,
  CutsceneSourceId,
  Source,
  UpgradeId,
} from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  CraftingStationId,
  LocationId,
  MinesBiomeId,
  PerkId,
  QuestId,
  QuestType,
  Season,
  StoreId,
  StoreUpgradeAction,
  TrackerData,
  VillagerId,
  WaterType,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import {
  formatBiomeName,
  formatStoreName,
  withIndefiniteArticle,
  withoutDefiniteArticle,
} from "#lib/utils/en-grammar.js";
import { requireBiome, requireEntry } from "#lib/utils/format.js";
import type { BaseSegmentLookups, NameLookup } from "#lib/utils/format.js";
import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

type SegmentLookups = {
  animalNames: NameLookup<TrackerData["animals"]>;
  dateNames: NameLookup<TrackerData["dates"]>;
  entityVisibility?: VisibilityCondition;
  itemVisibility: VisibilityLookup<TrackerData["items"]>;
  /** The locale every message & name in these lookups renders in. */
  locale: LocaleCode;
  locationNames: Partial<Record<string, string>>;
  monsterNames: Partial<Record<string, string>>;
  mountNames: NameLookup<TrackerData["mount"]["appearances"]>;
  museumWingNames: Partial<Record<string, string>>;
  questTypes: Partial<Record<QuestId, QuestType>>;
  questVillagerIds: Partial<Record<QuestId, VillagerId>>;
  recipeStations: Partial<Record<keyof TrackerData["recipes"], CraftingStationId>>;
  /** The game's season names in the active locale (`ui` chunk). */
  seasonNames: Record<Season, string>;
  stationNames: Partial<Record<string, string>>;
  storeVisibility: VisibilityLookup<TrackerData["stores"]>;
  villagerNames: NameLookup<TrackerData["villagers"]>;
  villagerVisibility: VisibilityLookup<TrackerData["villagers"]>;
  waterNames: Partial<Record<string, string>>;
} & BaseSegmentLookups &
  Pick<TrackerData, "categoryVisibility">;

type SourceSegment =
  | {
      condition: VisibilityCondition;
      spoilered?: [SourceSegment, ...SourceSegment[]];
      unspoilered: [SourceSegment, ...SourceSegment[]];
    }
  | { spoilered: true }
  | string;

type Segments = [SourceSegment, ...SourceSegment[]];
type Slot = SourceSegment | SourceSegment[];

/** A condition clause in both of the forms a store qualifier renders it in. */
interface StoreClause {
  /** Form inside an "after one of" list: "reaching Mines floor 20". */
  branch: string;
  /** Standalone form, appended after the store name: "after reaching Mines floor 20". */
  clause: string;
}

type VisibilityLookup<Names> = Partial<Record<keyof Names, VisibilityCondition>>;

const SPOILERED: SourceSegment = { spoilered: true };

type LocalizedLabel = () => string;

const CRAFTING_STATION_LABELS: Record<CraftingStationId, LocalizedLabel> = {
  blacksmithing: () => "Forge",
  dragon_forge: () => "Dragon Forge",
  kitchen: () => "Kitchen",
  mill: () => "Mill",
  stone_refinery: () => "Stone Refinery",
  woodcrafting: () => "Crafting Station",
};

const UPGRADE_MESSAGES: Record<UpgradeId, LocalizedLabel> = {
  adept_kitchen: () => "Upgrade to the adept kitchen",
  cozy_kitchen: () => "Upgrade to the cozy kitchen",
  farm_bridge: () => "Expand your farm",
  stairs: () => "Upgrade your home a fourth time",
};

/** A store's `upgradeAction`; a store without one reads as upgrading. */
const STORE_ACTION_CLAUSES: Record<StoreUpgradeAction, LocalizedLabel> = {
  repair: () => /* @wc-include */ "after repairing",
};

const SLOT_MARKER = /(?<slot>\d+)/u;

const buildBiomeLabel = (biomeId: MinesBiomeId, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatBiomeLabel(biomeId, lookups));

const formatBiomeLabel = (biomeId: MinesBiomeId, lookups: SegmentLookups): Segments => {
  const biome = requireBiome(biomeId, lookups.biomes);

  const condition: VisibilityCondition = { floor: biome.floors.start, type: "mineFloor" };
  const start = String(biome.floors.start);
  const end = String(biome.floors.end);

  return [
    {
      condition,
      spoilered: fillMessage(
        (slot) => `${slot(SPOILERED)} (Mines floors ${slot(SPOILERED)}–${slot(SPOILERED)})`,
      ),
      unspoilered: [
        `${formatBiomeName(biomeId, lookups.biomes, lookups.locale)} (Mines floors ${start}–${end})`,
      ],
    },
  ];
};

const buildPerkLabel = (perkId: PerkId, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatPerkLabel(perkId, lookups));

const formatPerkLabel = (perkId: PerkId, lookups: SegmentLookups): Segments => {
  const perk = requireEntry(lookups.perks, perkId, "perks");

  const skill = requireEntry(lookups.skillNames, perk.skillId, "skillNames");
  const tier = String(perk.tier);
  const level = lookups.perkTierLevels[perk.tier - 1];
  const condition: VisibilityCondition = {
    level,
    skillId: perk.skillId,
    type: "skillLevel",
  };

  return [
    {
      condition,
      spoilered: fillMessage(
        (slot) => /* @wc-include */ `the ${slot(SPOILERED)} perk (${skill} tier ${tier})`,
      ),
      unspoilered: [/* @wc-include */ `the ${perk.name} perk (${skill} tier ${tier})`],
    },
  ];
};

/** Each acquisition type's sources, for formatters that read their fields. */
type SourceByType = { [Type in Source as Type["type"]]: Type };

const formatItemLetter = (
  source: SourceByType["donate_item" | "ship_item"],
  lookups: SegmentLookups,
): Segments => {
  const itemName = requireEntry(lookups.itemNames, source.triggerItemId, "itemNames");
  const itemVis = lookups.itemVisibility[source.triggerItemId];
  const nameWithArticle = withIndefiniteArticle(itemName, lookups.locale);
  const itemSegment: SourceSegment =
    itemVis && itemVis.type !== "always"
      ? { condition: itemVis, unspoilered: [nameWithArticle] }
      : nameWithArticle;
  return fillMessage((slot) => {
    const item = slot(itemSegment);
    return source.type === "ship_item"
      ? `Receive in a letter after shipping ${item}`
      : `Receive in a letter after donating ${item}`;
  });
};

const SOURCE_FORMATTERS: {
  [Type in keyof SourceByType]: (source: SourceByType[Type], lookups: SegmentLookups) => Segments;
} = {
  animal_product: (source, lookups) => {
    if (source.animalId === undefined) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID; requireEntry throws if it's missing
      const perk = requireEntry(lookups.perks, "currency_of_care" as PerkId, "perks").name;
      return [`Give your pet a treat, or feed crops to a farm animal with the ${perk} perk`];
    }
    const animal = requireEntry(lookups.animalNames, source.animalId, "animalNames");
    return [`Collect from ${animal}`];
  },
  artifact_dig: (source, lookups) => {
    const locations = buildLocationList(source.locationIds, lookups);
    return [locations ? `Dig up at ${locations}` : "Dig up at an artifact dig site"];
  },
  artifact_replicator: (source, lookups) => {
    const item = requireEntry(lookups.itemNames, source.originalItemId, "itemNames");
    return [`Replicate from ${item}`];
  },
  bait_fish: () => ["Catch with bait"],
  breed: () => ["Breed"],
  bug_catch: (source, lookups) => {
    const locations = buildLocationList(source.locationIds, lookups);
    return [locations ? `Catch at ${locations}` : "Catch"];
  },
  chicken_statue: (source) =>
    "cost" in source
      ? [`Obtain from the Chicken Statue (${String(source.cost)} beads)`]
      : ["Obtain from the Chicken Statue after breeding every chicken tier"],
  crop: (source, lookups) => {
    const seed = requireEntry(lookups.itemNames, source.seedItemId, "itemNames");
    return [source.greenhouse ? `Grow in the greenhouse from ${seed}` : `Grow from ${seed}`];
  },
  cutscene: (source, lookups) => [buildCutsceneLabel(source.cutsceneId, lookups)],
  date: () => ["Receive on a date"],
  date_inspiration: (source, lookups) => {
    const item = requireEntry(lookups.itemNames, source.itemId, "itemNames");
    return [`Find the ${item}`];
  },
  date_inspiration_drop: (source, lookups) => {
    const date = requireEntry(lookups.dateNames, source.dateId, "dateNames");
    if (source.activity === "mines_chest") {
      return [
        `Chance to find in Mines chests after unlocking any date, until you unlock the ${date}`,
      ];
    }
    const location = requireEntry(lookups.locationNames, source.locationId, "locationNames");
    return [
      source.activity === "dig_site"
        ? `Chance to dig up at dig sites on ${location} after unlocking any date, until you unlock the ${date}`
        : `Find when you catch a fish at ${location} after unlocking any date, until you unlock the ${date}`,
    ];
  },
  default: () => ["Available from the start"],
  dive: (source, lookups) => {
    const waters = buildWaterList(source.waterTypes, lookups);
    return [waters ? `Dive in ${waters}` : "Dive"];
  },
  donate_item: formatItemLetter,
  engagement: () => ["Receive from Elsie after getting to 10 hearts with a dateable villager"],
  equipment: (source, lookups) => {
    const item = requireEntry(lookups.itemNames, source.itemId, "itemNames");
    return [`Use ${item}`];
  },
  festival: (source, lookups) => {
    const festival = requireEntry(lookups.festivals, source.festivalId, "festivals").name;
    const festivalDate = lookups.festivals[source.festivalId]?.date;
    const date = festivalDate
      ? formatDate(festivalDate.season, festivalDate.day, lookups.seasonNames)
      : undefined;
    if (source.storeId === undefined) {
      return [hasText(date) ? `Obtain at the ${festival} (${date})` : `Obtain at the ${festival}`];
    }
    const store = formatStoreName(source.storeId, lookups.stores, lookups.locale);
    return [
      hasText(date)
        ? `Purchase from ${store} at the ${festival} (${date})`
        : `Purchase from ${store} at the ${festival}`,
    ];
  },
  festival_activity: (source, lookups) => {
    const festival = requireEntry(lookups.festivals, source.festivalId, "festivals").name;
    return [`Participate in an activity at the ${festival}`];
  },
  fish: (source, lookups) => {
    const waters = buildWaterList(source.waterTypes, lookups);
    return [waters ? `Catch in ${waters}` : "Catch while fishing"];
  },
  fish_trap: () => ["Catch in a fish trap (requires bait)"],
  forage: (source, lookups) => {
    const locations = buildLocationList(source.locationIds, lookups);
    return [locations ? `Forage at ${locations}` : "Forage in the wild"];
  },
  horse_statue: (source, lookups) => buildHorseStatueSegments(source, lookups),
  letter: (source) => [
    source.trigger === "birthday" ? "Receive in a birthday letter" : "Receive in a letter",
  ],
  lost_and_found: () => ["Obtain from the Lost and Found chest"],
  mine: (source, lookups) => {
    const biomeLabel = formatBiomeLabel(source.biomeId, lookups);
    return fillMessage((slot) => `Mine in ${slot(biomeLabel)}`);
  },
  mine_fish: (source, lookups) => {
    if (source.biomeId === undefined) {
      return ["Fish in the Mines"];
    }
    const biomeLabel = formatBiomeLabel(source.biomeId, lookups);
    return fillMessage((slot) => `Fish in ${slot(biomeLabel)}`);
  },
  mine_floor: (source) => [`Reach Mines floor ${String(source.floor)}`],
  mines_chest: (source, lookups) => {
    const biomeLabel = formatBiomeLabel(source.biomeId, lookups);
    if (source.perkId === undefined) {
      return fillMessage((slot) => `Find in a Treasure Chest in ${slot(biomeLabel)}`);
    }
    const perkLabel = formatPerkLabel(source.perkId, lookups);
    return fillMessage(
      (slot) => `Find in a Treasure Chest in ${slot(biomeLabel)}, with ${slot(perkLabel)}`,
    );
  },
  mines_dig_site: (source, lookups) => {
    const biomeLabel = formatBiomeLabel(source.biomeId, lookups);
    if (!source.perkId) {
      return fillMessage((slot) => `Dig up in ${slot(biomeLabel)}`);
    }
    const perk = plainPerkLabel(source.perkId, lookups);

    return [
      {
        condition: { perkId: source.perkId, type: "perkUnlocked" },
        unspoilered: fillMessage((slot) => `Dig up in ${slot(biomeLabel)}, with ${perk}`),
      },
    ];
  },
  monster: (source, lookups) => [`Dropped by ${monsterName(source.monsterId, lookups)}`],
  monster_feed: (source, lookups) => [`Feed ${monsterName(source.monsterId, lookups)}`],
  museum_donation: (source, lookups) => {
    const wing = requireEntry(lookups.museumWingNames, source.wingId, "museumWingNames");
    return [
      plural(source.setCount, [
        `Complete ${source.setCount} set in the ${wing} wing`,
        `Complete ${source.setCount} sets in the ${wing} wing`,
      ]),
    ];
  },
  perk: (source, lookups) => {
    const perkLabel = formatPerkLabel(source.perkId, lookups);
    return fillMessage((slot) => `Unlock ${slot(perkLabel)}`);
  },
  perk_drop: (source, lookups) => {
    const perkLabel = formatPerkLabel(source.perkId, lookups);
    return fillMessage((slot) => `Random drop with ${slot(perkLabel)}`);
  },
  proposal: (source, lookups) => {
    const villager = requireEntry(lookups.villagerNames, source.villagerId, "villagerNames");
    return [`Propose to ${villager}`];
  },
  quest: (source, lookups) => buildQuestSegments(source, lookups),
  reach_day: (source, lookups) => {
    const { day, season, year } = source.triggerDate;
    const date =
      year !== undefined && year !== 0
        ? `${lookups.seasonNames[season]} ${String(day)}, Year ${String(year)}`
        : formatDate(season, day, lookups.seasonNames);
    return [`Receive in a letter after reaching ${date}`];
  },
  recipe: (source, lookups) => {
    const recipe = requireEntry(lookups.recipeNames, source.recipeId, "recipeNames");
    const stationId = requireEntry(lookups.recipeStations, source.recipeId, "recipeStations");
    const station = CRAFTING_STATION_LABELS[stationId]();
    return gatedSourceLabel(`Craft at ${station} via ${recipe}`, source.visibility);
  },
  renown: (source) => [`Get the town rank to level ${String(source.level)}`],
  ritual_chamber: (source, lookups) => {
    const perkLabel = formatPerkLabel(source.perkId, lookups);
    return fillMessage((slot) => `Craft at the Ritual Chamber with ${slot(perkLabel)}`);
  },
  scroll_bundle: (source, lookups) => {
    const storeName = buildStoreName(source.storeId, lookups);
    const qualifier = formatStoreQualifier(source, lookups);
    const bundleName = requireEntry(lookups.itemNames, source.bundleItemId, "itemNames");
    const bundleSegment: SourceSegment =
      lookups.entityVisibility && lookups.entityVisibility.type !== "always"
        ? { condition: lookups.entityVisibility, unspoilered: [bundleName] }
        : bundleName;
    return fillMessage((slot) =>
      qualifier === undefined
        ? `Purchase the ${slot(bundleSegment)} from ${slot(storeName)}`
        : `Purchase the ${slot(bundleSegment)} from ${slot(storeName)} (${slot(qualifier)})`,
    );
  },
  secret_chest: (source, lookups) => {
    const location = requireEntry(lookups.locationNames, source.locationId, "locationNames");
    return gatedSourceLabel(
      `Find in the Gold Treasure Chest in the ${location}`,
      source.visibility,
    );
  },
  ship_item: formatItemLetter,
  spouseGift: (source, lookups) => {
    const villager = requireEntry(lookups.villagerNames, source.villagerId, "villagerNames");
    return [`Get married to ${villager}`];
  },
  station: (source, lookups) => {
    const station = requireEntry(lookups.stationNames, source.stationId, "stationNames");
    return gatedSourceLabel(`Process at ${station}`, source.visibility);
  },
  store: (source, lookups) => {
    const storeName = buildStoreName(source.storeId, lookups);
    const qualifier = formatStoreQualifier(source, lookups);
    return fillMessage((slot) =>
      qualifier === undefined
        ? `Purchase from ${slot(storeName)}`
        : `Purchase from ${slot(storeName)} (${slot(qualifier)})`,
    );
  },
  treasure_chest: (source, lookups) => {
    const { name } = requireEntry(lookups.treasureChestTiers, source.tier, "treasureChestTiers");
    return [`Fish up ${withIndefiniteArticle(name, lookups.locale)}`];
  },
  tree: (source, lookups) => {
    const sapling = requireEntry(lookups.itemNames, source.saplingItemId, "itemNames");
    return [`Harvest from ${sapling}`];
  },
  upgrade: (source) => [UPGRADE_MESSAGES[source.upgradeId]()],
  wedding: () => ["Receive after getting married"],
  wishing_well: (source) => [`Obtain from the Wishing Well (${String(source.cost)}t)`],
};

const formatSource = <Type extends keyof SourceByType>(
  type: Type,
  source: SourceByType[Type],
  lookups: SegmentLookups,
): Segments => SOURCE_FORMATTERS[type](source, lookups);

const buildSourceSegments = (source: Source, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatSource(source.type, source, lookups));

const gatedSourceLabel = (label: string, condition?: VisibilityCondition): Segments =>
  condition && condition.type !== "always" ? [{ condition, unspoilered: [label] }] : [label];

/**
 * The conditions a store source needs before it sells the item, as one gated segment for the
 * `*_qualified` messages to place. Each clause is a bare phrase ("after repairing"), joined by the
 * locale's conjunction, so the message alone decides where the qualifier sits in the sentence.
 */
const buildStoreQualifier = (
  source: { storeId: StoreId; type: "scroll_bundle" | "store" } & Source,
  lookups: SegmentLookups,
): SourceSegment | undefined =>
  inLocale(lookups.locale, () => formatStoreQualifier(source, lookups));

/** What the player does to the store itself, then what its stock needs. */
const storeClauses = (
  { availability, storeId }: { availability?: AvailabilityCondition; storeId: StoreId },
  sourceVisibility: VisibilityCondition,
  lookups: SegmentLookups,
): string[] => {
  const storeGate = lookups.storeVisibility[storeId];
  const hasStoreGate =
    storeGate !== undefined &&
    storeGate.type !== "always" &&
    visibilityContains(sourceVisibility, storeGate);
  const storeQuestIds = storeGate ? collectQuestIds(storeGate) : new Set<QuestId>();
  const stockClauses = availability
    ? describeStoreAvailability(availability, lookups, storeQuestIds)
    : [];
  return [
    ...(hasStoreGate ? [storeActionClause(lookups.stores[storeId]?.upgradeAction)] : []),
    ...(stockClauses ?? []).map(({ clause }) => clause),
  ];
};

const formatStoreQualifier = (
  source: { storeId: StoreId; type: "scroll_bundle" | "store" } & Source,
  lookups: SegmentLookups,
): SourceSegment | undefined => {
  const { locale } = lookups;
  const sourceVisibility = source.visibility;
  if (!sourceVisibility || sourceVisibility.type === "always") {
    return undefined;
  }

  const clauses = storeClauses(source, sourceVisibility, lookups);
  if (clauses.length === 0) {
    return undefined;
  }

  return {
    condition: sourceVisibility,
    spoilered: fillMessage((slot) =>
      formatConjunction(
        clauses.map(() => slot(SPOILERED)),
        locale,
      ),
    ),
    unspoilered: [formatConjunction(clauses, locale)],
  };
};

interface DateLabelLocale {
  locale: LocaleCode;
  seasonNames: SegmentLookups["seasonNames"];
}

const formatDateLabel = (
  season: Season,
  day: number,
  { seasonNames, locale }: DateLabelLocale,
): string => inLocale(locale, () => formatDate(season, day, seasonNames));

const formatDate = (
  season: Season,
  day: number,
  seasonNames: SegmentLookups["seasonNames"],
): string => /* @wc-include */ `${seasonNames[season]} ${String(day)}`;

/** One "after one of" option: its first clause in branch form, any further ones appended. */
const branchLabel = (clauses: StoreClause[]): string =>
  clauses
    .map(({ branch, clause }, index) => (index === 0 ? branch : /* @wc-include */ `, ${clause}`))
    .join("");

const buildCookingChallengeSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const recipeName =
    source.challengeRecipeId === undefined
      ? requireEntry(lookups.questNames, source.questId, "questNames")
      : requireEntry(lookups.recipeNames, source.challengeRecipeId, "recipeNames");
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.cooking;

  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [recipeName] }
      : recipeName;

  const inner = fillMessage((slot) => `Complete the ${slot(nameSegment)} cooking challenge`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildCrownQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const subject = crownRequestSubject(questName);
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.crown;

  const subjectSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [subject] }
      : subject;

  const inner = fillMessage((slot) => `Complete the Crown Request for ${slot(subjectSegment)}`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildFetchQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const villagerId = lookups.questVillagerIds[source.questId];
  const villagerName =
    villagerId === undefined
      ? "???"
      : requireEntry(lookups.villagerNames, villagerId, "villagerNames");
  const villagerVis = villagerId === undefined ? undefined : lookups.villagerVisibility[villagerId];
  const questVis = source.visibility;

  const villagerSegment: SourceSegment =
    villagerVis && villagerVis.type !== "always"
      ? { condition: villagerVis, unspoilered: [villagerName] }
      : villagerName;

  const itemId = source.requestedItemId;
  const itemName =
    itemId === undefined ? "???" : requireEntry(lookups.itemNames, itemId, "itemNames");
  const itemSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [itemName] }
      : itemName;

  return fillMessage(
    (slot) => `Complete ${slot(villagerSegment)}’s request for ${slot(itemSegment)}`,
  );
};

const buildHeartQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;

  const villagerId = lookups.questVillagerIds[source.questId];
  const villagerName =
    villagerId === undefined
      ? "???"
      : requireEntry(lookups.villagerNames, villagerId, "villagerNames");
  const villagerVis = villagerId === undefined ? undefined : lookups.villagerVisibility[villagerId];

  const villagerSegment: SourceSegment =
    villagerVis && villagerVis.type !== "always"
      ? { condition: villagerVis, unspoilered: [villagerName] }
      : villagerName;
  const questSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [questName] }
      : questName;

  return fillMessage((slot) => `Complete ${slot(villagerSegment)}’s ${slot(questSegment)} quest`);
};

/** Each reviewed cutscene's own wording; the game names none of them. */
const buildCutsceneLabel = (cutsceneId: CutsceneSourceId, lookups: SegmentLookups): string => {
  switch (cutsceneId) {
    case "elsie_dating_tutorial": {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID; requireEntry throws if it's missing
      const villager = requireEntry(lookups.villagerNames, "elsie" as VillagerId, "villagerNames");
      return `Receive during ${villager}’s dating tutorial`;
    }
    case "great_bird_0": {
      return "Receive in a cutscene after you marry";
    }
  }
};

const buildHorseStatueSegments = (
  source: { type: "horse_statue" } & Source,
  lookups: SegmentLookups,
): Segments => {
  // A mount perk needs the mount itself; its row is hidden until that mount is revealed.
  if ("mountAppearanceId" in source) {
    const mount = requireEntry(lookups.mountNames, source.mountAppearanceId, "mountNames");
    return [`Buy at the Horse Statue (${String(source.cost)} essence) once you have the ${mount}`];
  }
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;

  // The English message supplies "the", as for story quests.
  const displayName = withoutDefiniteArticle(questName, lookups.locale);
  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [displayName] }
      : displayName;

  return fillMessage(
    (slot) =>
      `Unlock at the Horse Statue (${String(source.cost)} essence) after starting the ${slot(nameSegment)} quest`,
  );
};

const buildLocationList = (
  locationIds: LocationId[] | undefined,
  lookups: SegmentLookups,
): string =>
  formatAlternatives(
    (locationIds ?? []).map((id) => requireEntry(lookups.locationNames, id, "locationNames")),
    lookups.locale,
  );

const buildMissionQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.mission;

  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [questName] }
      : questName;

  const inner = fillMessage((slot) => `Complete the ${slot(nameSegment)} mission`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const questType = source.questType ?? lookups.questTypes[source.questId];
  if (!questType) {
    throw new Error(`Unknown quest type for ${source.questId}`);
  }

  switch (questType) {
    case "cooking": {
      return buildCookingChallengeSegments(source, lookups);
    }
    case "crown": {
      return buildCrownQuestSegments(source, lookups);
    }
    case "fetch": {
      return buildFetchQuestSegments(source, lookups);
    }
    case "heart": {
      return buildHeartQuestSegments(source, lookups);
    }
    case "mission": {
      return buildMissionQuestSegments(source, lookups);
    }
    case "story": {
      return buildStoryQuestSegments(source, lookups);
    }
  }
};

const buildStoreName = (storeId: StoreId, lookups: SegmentLookups): Segments => {
  const vis = lookups.storeVisibility[storeId];
  const name = formatStoreName(storeId, lookups.stores, lookups.locale);
  if (!vis || vis.type === "always") {
    return [name];
  }
  return [{ condition: vis, unspoilered: [name] }];
};

const buildStoryQuestSegments = (
  source: { type: "quest" } & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;

  // The English message supplies "the", so drop the name's own to avoid "the The".
  const displayName = withoutDefiniteArticle(questName, lookups.locale);
  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [displayName] }
      : displayName;

  return fillMessage((slot) => `Complete the ${slot(nameSegment)} quest`);
};

const buildWaterList = (waterTypes: undefined | WaterType[], lookups: SegmentLookups): string =>
  formatAlternatives(
    (waterTypes ?? []).map((waterType) =>
      requireEntry(lookups.waterNames, waterType, "waterNames"),
    ),
    lookups.locale,
  );

const collectQuestIds = (condition: VisibilityCondition): Set<QuestId> => {
  if (condition.type === "questAvailable" || condition.type === "questCompleted") {
    return new Set([condition.questId]);
  }
  if (condition.type === "and" || condition.type === "or") {
    return new Set(condition.conditions.flatMap((child) => [...collectQuestIds(child)]));
  }
  return new Set();
};

/**
 * The subject of a crown request's name, without the "Crown Request:" prefix every locale gives
 * it. Locales separate the prefix with a colon (`:` or `：`) or, in Japanese, a line break.
 */
const crownRequestSubject = (questName: string): string => {
  const subject = questName.replace(/^[^:：\n]*[:：\n]\s*/u, "");
  if (subject !== questName) {
    return subject;
  }
  return questName.replace(/^Crown Request\s*/u, "");
};

const same = (text: string): StoreClause => ({ branch: text, clause: text });

/** Each condition type's conditions, for the describers that read their fields. */
type ConditionByType = { [Type in AvailabilityCondition as Type["type"]]: Type };

type AvailabilityDescriber<Type extends keyof ConditionByType> = (
  condition: ConditionByType[Type],
  lookups: SegmentLookups,
  storeQuestIds: ReadonlySet<QuestId>,
) => StoreClause[] | undefined;

/** The store page already shows when a store sells the item, so these need no clause. */
const needsNoClause = (): StoreClause[] => [];

/** A condition with no phrase. `all` skips it; `any` leaves out its whole list. */
const hasNoClause = (): undefined => undefined;

const describeQuest: AvailabilityDescriber<"quest"> = (
  { questId, state },
  lookups,
  storeQuestIds,
) => {
  if (storeQuestIds.has(questId)) {
    return [];
  }
  if (questId.startsWith("repair_")) {
    return [same(/* @wc-include */ "after repairing")];
  }
  if (questId.startsWith("upgrade_")) {
    return [same(/* @wc-include */ "after upgrading")];
  }
  const quest = requireEntry(lookups.questNames, questId, "questNames");
  return state === "completed"
    ? [
        {
          branch: /* @wc-include */ `completing ${quest}`,
          clause: /* @wc-include */ `after completing ${quest}`,
        },
      ]
    : [
        {
          branch: `${quest} is available`,
          clause: /* @wc-include */ `once ${quest} is available`,
        },
      ];
};

const AVAILABILITY_DESCRIBERS: {
  [Type in keyof ConditionByType]: AvailabilityDescriber<Type>;
} = {
  all: ({ conditions }, lookups, storeQuestIds) =>
    conditions.flatMap((child) => describeStoreAvailability(child, lookups, storeQuestIds) ?? []),
  always: needsNoClause,
  any: ({ conditions }, lookups, storeQuestIds) => {
    const branches = conditions.map(
      (child) => describeStoreAvailability(child, lookups, storeQuestIds) ?? [],
    );
    if (branches.some((branch) => branch.length === 0)) {
      return;
    }
    const options = formatAlternatives(
      branches.map((branch) => branchLabel(branch)),
      lookups.locale,
    );
    return [same(/* @wc-include */ `after one of: ${options}`)];
  },
  dateUnlocked: hasNoClause,
  gamePredicate: hasNoClause,
  hasUpperFloor: () => [same(/* @wc-include */ "after upgrading your home")],
  heartLevel: (condition, lookups) => {
    const villager = requireEntry(lookups.villagerNames, condition.villagerId, "villagerNames");
    const level = String(condition.level);
    return [
      {
        branch: `${level} hearts with ${villager}`,
        clause: /* @wc-include */ `at ${level} hearts with ${villager}`,
      },
    ];
  },
  isDating: () => [same(/* @wc-include */ "while dating someone")],
  itemAcquired: hasNoClause,
  mineFloor: (condition) => {
    const floor = String(condition.floor);
    return [
      {
        branch: /* @wc-include */ `reaching Mines floor ${floor}`,
        clause: /* @wc-include */ `after reaching Mines floor ${floor}`,
      },
    ];
  },
  not: hasNoClause,
  perkUnlocked: ({ perkId }, lookups) => {
    const perk = plainPerkLabel(perkId, lookups);
    return [{ branch: perk, clause: /* @wc-include */ `with ${perk}` }];
  },
  quest: describeQuest,
  reachedSeason: (condition, lookups) => {
    const season = lookups.seasonNames[condition.season];
    return [
      {
        branch: /* @wc-include */ `reaching ${season}`,
        clause: /* @wc-include */ `after reaching ${season}`,
      },
    ];
  },
  renownLevel: hasNoClause,
  season: needsNoClause,
  skillLevel: (condition, lookups) => {
    const skill = requireEntry(lookups.skillNames, condition.skillId, "skillNames");
    const level = String(condition.level);
    return [
      {
        branch: `${skill} level ${level}`,
        clause: /* @wc-include */ `at ${skill} level ${level}`,
      },
    ];
  },
  time: needsNoClause,
  weather: needsNoClause,
};

const describeCondition = <Type extends keyof ConditionByType>(
  type: Type,
  ...args: Parameters<AvailabilityDescriber<Type>>
): StoreClause[] | undefined => AVAILABILITY_DESCRIBERS[type](...args);

/** The clauses a condition needs, or `undefined` when it has no phrase. */
const describeStoreAvailability = (
  condition: AvailabilityCondition,
  lookups: SegmentLookups,
  storeQuestIds: ReadonlySet<QuestId>,
): StoreClause[] | undefined =>
  describeCondition(condition.type, condition, lookups, storeQuestIds);

/**
 * Renders a localized message whose placeholders hold segments rather than plain text. `render`
 * receives a `slot` function that swaps a segment for a private-use marker; the rendered string is
 * split back apart at the markers, so each locale's word order decides where the segments land.
 */
const fillMessage = (render: (slot: (value: Slot) => string) => string): Segments => {
  const slots: Slot[] = [];
  const text = render((value) => {
    slots.push(value);
    return `${String(slots.length - 1)}`;
  });

  const used = new Set<number>();
  const parts = text.split(SLOT_MARKER).map((part, index) => {
    if (index % 2 === 0) {
      return part;
    }
    const slotIndex = Number(part);
    used.add(slotIndex);
    return slots[slotIndex] ?? [];
  });
  if (used.size !== slots.length) {
    throw new Error(`Message dropped a placeholder: ${JSON.stringify(text)}`);
  }

  return joinSegments(...parts.filter((part) => part !== ""));
};

/** Joins alternatives the way the locale writes "A, B, or C". */
const formatAlternatives = (items: string[], locale: LocaleCode): string =>
  new Intl.ListFormat(locale, { type: "disjunction" }).format(items);

/** Joins required conditions the way the locale writes "A, B, and C". */
const formatConjunction = (items: string[], locale: LocaleCode): string =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(items);

const joinSegments = (...parts: (SourceSegment | SourceSegment[])[]): Segments => {
  const merged: SourceSegment[] = [];
  for (const segment of parts.flat()) {
    const last = merged.at(-1);
    if (typeof segment === "string" && typeof last === "string") {
      merged[merged.length - 1] = last + segment;
    } else {
      merged.push(segment);
    }
  }

  if (!isNonEmptyArray(merged)) {
    throw new Error("joinSegments: no segments provided");
  }
  return merged;
};

const monsterName = (monsterId: string, lookups: SegmentLookups): string => {
  if (monsterId === "any") {
    return /* @wc-include */ "any monster";
  }
  return requireEntry(lookups.monsterNames, monsterId, "monsterNames");
};

const plainPerkLabel = (perkId: PerkId, lookups: SegmentLookups): string => {
  const perk = requireEntry(lookups.perks, perkId, "perks");
  const skill = requireEntry(lookups.skillNames, perk.skillId, "skillNames");
  return /* @wc-include */ `the ${perk.name} perk (${skill} tier ${String(perk.tier)})`;
};

const storeActionClause = (action: StoreUpgradeAction | undefined): string =>
  action ? STORE_ACTION_CLAUSES[action]() : /* @wc-include */ "after upgrading";

const visibilityContains = (
  condition: VisibilityCondition,
  expected: VisibilityCondition,
): boolean => {
  if (
    (condition.type === "questAvailable" || condition.type === "questCompleted") &&
    (expected.type === "questAvailable" || expected.type === "questCompleted")
  ) {
    return condition.questId === expected.questId;
  }
  if (condition.type === "and" || condition.type === "or") {
    return condition.conditions.some((child) => visibilityContains(child, expected));
  }
  return JSON.stringify(condition) === JSON.stringify(expected);
};

export {
  buildBiomeLabel,
  buildPerkLabel,
  buildSourceSegments,
  buildStoreQualifier,
  formatDateLabel,
};
export type { SegmentLookups, SourceSegment };
