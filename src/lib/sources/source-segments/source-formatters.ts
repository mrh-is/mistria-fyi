import plural from "#lib/i18n/catalogs/plural.js";
import type { Source } from "#lib/types/acquisition.js";
import type { PerkId } from "#lib/types/tracker-data.js";
import {
  formatStoreName,
  withIndefiniteArticle,
  withoutDefiniteArticle,
} from "#lib/utils/en-grammar.js";
import { requireEntry } from "#lib/utils/format.js";
import { hasText } from "#lib/utils/has-text.js";

import { CRAFTING_STATION_LABELS, UPGRADE_MESSAGES } from "./fixed-labels.js";
import {
  buildCutsceneLabel,
  buildLocationList,
  buildStoreName,
  buildWaterList,
  formatBiomeLabel,
  formatDate,
  formatPerkLabel,
  monsterName,
  plainPerkLabel,
} from "./labels.js";
import { buildQuestSegments } from "./quest-segments.js";
import type { SegmentLookups, Segments, SourceSegment } from "./segments.js";
import { fillMessage, gatedSourceLabel } from "./segments.js";
import { formatStoreQualifier } from "./store-qualifier.js";

/** Each acquisition type's sources, for formatters that read their fields. */
type SourceByType = { readonly [Type in Source as Type["type"]]: Type };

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
    const { day, season, year } =
      "festivalId" in source
        ? {
            ...requireEntry(lookups.festivals, source.festivalId, "festivals").date,
            year: undefined,
          }
        : source.triggerDate;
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

const buildHorseStatueSegments = (
  source: Readonly<{ type: "horse_statue" }> & Source,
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

export { SOURCE_FORMATTERS };
export type { SourceByType };
