import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { isRecord, lookup } from "#lib/utils/record.js";

import { extractSealCutsceneQuests } from "../extract/seal-cutscene-quests.js";
import { forEachItem } from "../extractor-helpers.js";
import { getCutsceneRecords } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { entriesFromRecord, validateReviewedEntries } from "./entry.js";
import { ITEM_EXCLUSION_ENTRIES, cosmeticExclusions } from "./exclusions.js";
import {
  ANIMAL_FEEDING_REWARD_ENTRIES,
  CROWN_QUEST_GATE,
  CUTSCENE_QUEST_ENTRIES,
  DRAGON_FORGE_RULE,
  EXCEPTIONS_ENTRIES,
  FESTIVAL_SEASON_MAP_ENTRIES,
  HAYDENS_BARN_GATE,
  KNOWN_STORES_ENTRIES,
  MINE_SEAL_FLOORS_ENTRIES,
  MINE_SUBCAT_TO_BIOME_ENTRIES,
  MOUNT_APPEARANCE_UNLOCK_ENTRIES,
  PERK_BY_ITEM_ID_ENTRIES,
  PERK_BY_SUBCATEGORY_ENTRIES,
  SPELL_SOURCES_ENTRIES,
  STORE_UNLOCK_QUESTS_ENTRIES,
  STORY_PREREQUISITE_OVERRIDES_ENTRIES,
  UPGRADE_ACTIONS_ENTRIES,
  VILLAGER_GATES_ENTRIES,
} from "./game-facts.js";
import { SKILL_ENGLISH_NAMES } from "./ordinal-names.js";
import {
  COSMETIC_OVERRIDES,
  ITEM_SOURCE_REPLACEMENTS,
  getItemOverrides,
  reviewedSourceEntries,
} from "./sources.js";

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const records = (value: unknown): Readonly<Record<string, Readonly<Record<string, unknown>>>> =>
  Object.fromEntries(Object.entries(record(value)).map(([id, entry]) => [id, record(entry)]));
const nativeGate = (
  target: Readonly<Record<string, unknown>> | undefined,
  questId: string | undefined,
): boolean => questId !== undefined && record(target?.requirements).completed_quest === questId;

const ids = (values: Readonly<Record<string, unknown>>): Set<string> =>
  new Set(Object.keys(values));

const indexReviewedItems = (fiddle: ParsedGameData) => {
  const items: Record<string, Record<string, unknown>> = {};
  const subcategories = new Set<string>();
  forEachItem(fiddle, (id, item, { subCategory: subcategory }) => {
    items[id] = item;
    subcategories.add(subcategory);
  });
  return { items, subcategories };
};

const readReviewedRegistries = (fiddle: ParsedGameData) => {
  const quests = Object.fromEntries(
    Object.values(records(fiddle.quests)).flatMap((group) => Object.entries(group)),
  );
  const stores = records(fiddle.stores);
  const villagers = records(fiddle.npcs);
  const spells = records(fiddle.spells);
  const perks = records(fiddle.perks);
  const assets = records(fiddle.player_assets);
  const cutscenes = getCutsceneRecords(fiddle);
  return { assets, cutscenes, perks, quests, spells, stores, villagers };
};

const validateReviewedQuestGates = (
  fiddle: ParsedGameData,
  {
    cutscenes,
    spells,
    stores,
    villagers,
  }: Pick<
    DeepReadonly<ReturnType<typeof readReviewedRegistries>>,
    "cutscenes" | "spells" | "stores" | "villagers"
  >,
  questIds: ReadonlySet<string>,
): void => {
  const sealCutscenes = extractSealCutsceneQuests(fiddle);
  validateReviewedEntries("cutscene quest", CUTSCENE_QUEST_ENTRIES, {
    isNative: (entry) =>
      lookup(cutscenes, entry.id)?.quest_to_progress === entry.value.questId ||
      lookup(sealCutscenes, entry.id)?.questId === entry.value.questId,
    nativeIds: ids(cutscenes),
  });
  validateReviewedEntries("store gate", STORE_UNLOCK_QUESTS_ENTRIES, {
    isNative: (entry) => nativeGate(stores[entry.id], entry.value),
    nativeIds: ids(stores),
  });
  validateReviewedEntries("villager gate", VILLAGER_GATES_ENTRIES, {
    isNative: (entry) =>
      entry.value.type === "questCompleted" && nativeGate(villagers[entry.id], entry.value.questId),
    nativeIds: ids(villagers),
  });
  validateReviewedEntries("spell quest", SPELL_SOURCES_ENTRIES, {
    isNative: (entry) => lookup(spells, entry.id)?.quest_to_unlock === entry.value,
    nativeIds: ids(spells),
  });
  validateReviewedEntries("story prerequisite", STORY_PREREQUISITE_OVERRIDES_ENTRIES, {
    isNative: (entry) => {
      const native = Object.values({ ...records(fiddle.letters), ...cutscenes }).filter(
        (source) =>
          source.quest_to_start === entry.id ||
          source.quest_to_progress === entry.id ||
          (Array.isArray(source.quest_to_start) && source.quest_to_start.includes(entry.id)),
      );
      return entry.value.every((id) =>
        native.some((source) => record(source.requirements).completed_quest === id),
      );
    },
    nativeIds: questIds,
  });
};

const validateCrownGate = (fiddle: ParsedGameData): void => {
  validateReviewedEntries("crown gate", [CROWN_QUEST_GATE], {
    isNative: () => record(record(fiddle.quests).crown_quests).renown_level !== undefined,
    nativeIds: ids(record(fiddle.quests)),
  });
};

const validateReviewedRecipeTargets = (
  items: ReturnType<typeof records>,
  subcategories: ReadonlySet<string>,
): void => {
  // Recipe obsolescence compares native collector snapshots in collectRecipeOnlySources.
  validateReviewedEntries("recipe perk category", PERK_BY_SUBCATEGORY_ENTRIES, {
    nativeIds: subcategories,
  });
  validateReviewedEntries("recipe perk item", PERK_BY_ITEM_ID_ENTRIES, { nativeIds: ids(items) });
  validateReviewedEntries("recipe exception", EXCEPTIONS_ENTRIES, { nativeIds: ids(items) });
};

const validateReviewedWorldFacts = (
  fiddle: ParsedGameData,
  { items, subcategories }: DeepReadonly<ReturnType<typeof indexReviewedItems>>,
  {
    questIds,
    stores,
  }: Readonly<{ questIds: ReadonlySet<string>; stores: ReturnType<typeof records> }>,
): void => {
  validateReviewedEntries("known store", KNOWN_STORES_ENTRIES, { nativeIds: ids(stores) });
  validateReviewedEntries("store action", UPGRADE_ACTIONS_ENTRIES, {
    isNative: (entry) => lookup(stores, entry.id)?.upgrade_action === entry.value,
    nativeIds: ids(stores),
  });
  validateReviewedEntries("mine category", MINE_SUBCAT_TO_BIOME_ENTRIES, {
    isNative: (entry) =>
      record(record(fiddle.items).mines)[entry.id] !== undefined &&
      record(record(record(fiddle.items).mines)[entry.id]).biome_id === entry.value,
    nativeIds: subcategories,
  });
  validateReviewedEntries("mine seal floor", MINE_SEAL_FLOORS_ENTRIES, {
    nativeIds: ids(record(fiddle.seals)),
  });
  validateReviewedEntries("animal feeding reward", ANIMAL_FEEDING_REWARD_ENTRIES, {
    nativeIds: ids(items),
  });
  validateReviewedRecipeTargets(items, subcategories);
  validateReviewedEntries(
    "festival season",
    FESTIVAL_SEASON_MAP_ENTRIES.filter((entry) => entry.id === "harvest"),
    {
      isNative: (entry) => record(record(fiddle.festivals).harvest).season === entry.value,
      nativeIds: ids(record(fiddle.festivals)),
    },
  );
  validateCrownGate(fiddle);
  validateReviewedEntries("barn gate", [HAYDENS_BARN_GATE], { nativeIds: questIds });
};

const validateReviewedSkillsAndMount = (
  fiddle: ParsedGameData,
  items: ReturnType<typeof records>,
): void => {
  const animals = record(record(fiddle.ranching).animals);
  const horseVariants = records(record(animals.horse).variants);
  validateReviewedEntries("mount appearance", MOUNT_APPEARANCE_UNLOCK_ENTRIES, {
    nativeIds: new Set(
      Object.keys(horseVariants).filter((id) => horseVariants[id].acquirable === false),
    ),
  });
  validateReviewedEntries("dragon forge classification", [DRAGON_FORGE_RULE], {
    isNative: () =>
      Object.entries(items)
        .filter(([id]) => id.startsWith(DRAGON_FORGE_RULE.id))
        .every(([, item]) => item.production_method === DRAGON_FORGE_RULE.value),
    nativeIds: new Set(
      Object.keys(items)
        .filter((id) => id.startsWith(DRAGON_FORGE_RULE.id))
        .map(() => DRAGON_FORGE_RULE.id),
    ),
  });
  validateReviewedEntries(
    "skill name",
    entriesFromRecord(
      SKILL_ENGLISH_NAMES,
      "English ui/skill_menu source cache in game 1.0.5",
      "skills.toml lacks display names",
    ),
    {
      isNative: (entry) => record(record(fiddle.skills)[entry.id]).name === entry.value,
      nativeIds: ids(record(fiddle.skills)),
    },
  );
};

const validateReviewedReferenceIds = (
  questIds: ReadonlySet<string>,
  perks: ReturnType<typeof records>,
): void => {
  for (const questId of [
    ...STORE_UNLOCK_QUESTS_ENTRIES.map(({ value }) => value),
    ...SPELL_SOURCES_ENTRIES.map(({ value }) => value),
    ...CUTSCENE_QUEST_ENTRIES.map(({ value }) => value.questId),
    ...STORY_PREREQUISITE_OVERRIDES_ENTRIES.flatMap(({ value }) => value),
    ...VILLAGER_GATES_ENTRIES.flatMap(({ value }) =>
      value.type === "questCompleted" ? [value.questId] : [],
    ),
  ]) {
    if (!questIds.has(questId)) {
      throw new Error(`Missing reviewed quest reference: ${questId}`);
    }
  }
  for (const reference of [...PERK_BY_ITEM_ID_ENTRIES, ...PERK_BY_SUBCATEGORY_ENTRIES]) {
    if (!Object.hasOwn(perks, reference.value)) {
      throw new Error(`Missing reviewed perk reference: ${reference.value}`);
    }
  }
};

const validateReviewedSources = (
  fiddle: ParsedGameData,
  items: ReturnType<typeof records>,
  assets: ReturnType<typeof records>,
): void => {
  validateReviewedEntries("cosmetic exclusion", cosmeticExclusions(fiddle), {
    isNative: (entry) =>
      lookup(assets, entry.id)?.default_unlocked === true ||
      (entry.id.startsWith("baby_back_") && lookup(assets, entry.id)?.name !== ""),
    nativeIds: ids(assets),
  });
  const misc = record(fiddle.misc);
  const price = record(misc.wishing_well).low_price;
  if (typeof price !== "number" || !Number.isFinite(price)) {
    throw new TypeError("Missing native wishing well low price");
  }
  validateReviewedEntries("items", reviewedSourceEntries(getItemOverrides(price)), {
    nativeIds: ids(items),
  });
  validateReviewedEntries("items", reviewedSourceEntries(ITEM_SOURCE_REPLACEMENTS), {
    nativeIds: ids(items),
  });
  validateReviewedEntries("item exclusion", ITEM_EXCLUSION_ENTRIES, { nativeIds: ids(items) });
  validateReviewedEntries("cosmetics", reviewedSourceEntries(COSMETIC_OVERRIDES), {
    nativeIds: ids(assets),
  });
};

/** Production preflight: validate the complete reviewed registry against unfiltered native tables. */
export const validateReviewedGameFacts = (fiddle: ParsedGameData): void => {
  const { items, subcategories } = indexReviewedItems(fiddle);
  const { assets, cutscenes, perks, quests, spells, stores, villagers } =
    readReviewedRegistries(fiddle);
  const questIds = ids(quests);
  validateReviewedQuestGates(fiddle, { cutscenes, spells, stores, villagers }, questIds);
  validateReviewedWorldFacts(fiddle, { items, subcategories }, { questIds, stores });
  validateReviewedSkillsAndMount(fiddle, items);
  validateReviewedReferenceIds(questIds, perks);
  validateReviewedSources(fiddle, items, assets);
};
