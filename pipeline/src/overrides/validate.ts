import { isRecord, lookup } from "#lib/utils/record.js";

import { extractSealCutsceneQuests } from "../extract/cutscene-quest-map.js";
import { forEachItem } from "../extractor-helpers.js";
import { getCutsceneRecords } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { entriesFromRecord, validateReviewedEntries } from "./entry.js";
import type { ReviewedEntry } from "./entry.js";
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
const records = (value: unknown): Record<string, Record<string, unknown>> =>
  Object.fromEntries(Object.entries(record(value)).map(([id, entry]) => [id, record(entry)]));
const nativeGate = (
  target: Record<string, unknown> | undefined,
  questId: string | undefined,
): boolean => questId !== undefined && record(target?.requirements).completed_quest === questId;

const validate = <Value>(
  label: string,
  entries: readonly ReviewedEntry<Value>[],
  targets: ReadonlySet<string>,
  obsolete: (entry: ReviewedEntry<Value>) => boolean = () => false,
): void => {
  validateReviewedEntries(label, entries, targets, obsolete);
};
const ids = (values: Record<string, unknown>): Set<string> => new Set(Object.keys(values));

const indexReviewedItems = (fiddle: ParsedGameData) => {
  const items: Record<string, Record<string, unknown>> = {};
  const subcategories = new Set<string>();
  forEachItem(fiddle, (id, item, _category, subcategory) => {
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
    ReturnType<typeof readReviewedRegistries>,
    "cutscenes" | "spells" | "stores" | "villagers"
  >,
  questIds: ReadonlySet<string>,
): void => {
  const sealCutscenes = extractSealCutsceneQuests(fiddle);
  validate(
    "cutscene quest",
    CUTSCENE_QUEST_ENTRIES,
    ids(cutscenes),
    (entry) =>
      lookup(cutscenes, entry.id)?.quest_to_progress === entry.value.questId ||
      lookup(sealCutscenes, entry.id)?.questId === entry.value.questId,
  );
  validate("store gate", STORE_UNLOCK_QUESTS_ENTRIES, ids(stores), (entry) =>
    nativeGate(stores[entry.id], entry.value),
  );
  validate(
    "villager gate",
    VILLAGER_GATES_ENTRIES,
    ids(villagers),
    (entry) =>
      entry.value.type === "questCompleted" && nativeGate(villagers[entry.id], entry.value.questId),
  );
  validate(
    "spell quest",
    SPELL_SOURCES_ENTRIES,
    ids(spells),
    (entry) => lookup(spells, entry.id)?.quest_to_unlock === entry.value,
  );
  validate("story prerequisite", STORY_PREREQUISITE_OVERRIDES_ENTRIES, questIds, (entry) => {
    const native = Object.values({ ...records(fiddle.letters), ...cutscenes }).filter(
      (source) =>
        source.quest_to_start === entry.id ||
        source.quest_to_progress === entry.id ||
        (Array.isArray(source.quest_to_start) && source.quest_to_start.includes(entry.id)),
    );
    return entry.value.every((id) =>
      native.some((source) => record(source.requirements).completed_quest === id),
    );
  });
};

const validateCrownGate = (fiddle: ParsedGameData): void => {
  validate(
    "crown gate",
    [CROWN_QUEST_GATE],
    ids(record(fiddle.quests)),
    () => record(record(fiddle.quests).crown_quests).renown_level !== undefined,
  );
};

const validateReviewedRecipeTargets = (
  items: ReturnType<typeof records>,
  subcategories: ReadonlySet<string>,
): void => {
  // Recipe obsolescence compares native collector snapshots in collectRecipeOnlySources.
  validate("recipe perk category", PERK_BY_SUBCATEGORY_ENTRIES, subcategories);
  validate("recipe perk item", PERK_BY_ITEM_ID_ENTRIES, ids(items));
  validate("recipe exception", EXCEPTIONS_ENTRIES, ids(items));
};

const validateReviewedWorldFacts = (
  fiddle: ParsedGameData,
  { items, subcategories }: ReturnType<typeof indexReviewedItems>,
  { questIds, stores }: { questIds: ReadonlySet<string>; stores: ReturnType<typeof records> },
): void => {
  validate("known store", KNOWN_STORES_ENTRIES, ids(stores));
  validate(
    "store action",
    UPGRADE_ACTIONS_ENTRIES,
    ids(stores),
    (entry) => lookup(stores, entry.id)?.upgrade_action === entry.value,
  );
  validate(
    "mine category",
    MINE_SUBCAT_TO_BIOME_ENTRIES,
    subcategories,
    (entry) =>
      record(record(fiddle.items).mines)[entry.id] !== undefined &&
      record(record(record(fiddle.items).mines)[entry.id]).biome_id === entry.value,
  );
  validate("mine seal floor", MINE_SEAL_FLOORS_ENTRIES, ids(record(fiddle.seals)));
  validate("animal feeding reward", ANIMAL_FEEDING_REWARD_ENTRIES, ids(items));
  validateReviewedRecipeTargets(items, subcategories);
  validate(
    "festival season",
    FESTIVAL_SEASON_MAP_ENTRIES.filter((entry) => entry.id === "harvest"),
    ids(record(fiddle.festivals)),
    (entry) => record(record(fiddle.festivals).harvest).season === entry.value,
  );
  validateCrownGate(fiddle);
  validate("barn gate", [HAYDENS_BARN_GATE], questIds);
};

const validateReviewedSkillsAndMount = (
  fiddle: ParsedGameData,
  items: ReturnType<typeof records>,
): void => {
  const animals = record(record(fiddle.ranching).animals);
  const horseVariants = records(record(animals.horse).variants);
  validate(
    "mount appearance",
    MOUNT_APPEARANCE_UNLOCK_ENTRIES,
    new Set(Object.keys(horseVariants).filter((id) => horseVariants[id].acquirable === false)),
  );
  validate(
    "dragon forge classification",
    [DRAGON_FORGE_RULE],
    new Set(
      Object.keys(items)
        .filter((id) => id.startsWith(DRAGON_FORGE_RULE.id))
        .map(() => DRAGON_FORGE_RULE.id),
    ),
    () =>
      Object.entries(items)
        .filter(([id]) => id.startsWith(DRAGON_FORGE_RULE.id))
        .every(([, item]) => item.production_method === DRAGON_FORGE_RULE.value),
  );
  validate(
    "skill name",
    entriesFromRecord(
      SKILL_ENGLISH_NAMES,
      "English ui/skill_menu source cache in game 1.0.5",
      "skills.toml lacks display names",
    ),
    ids(record(fiddle.skills)),
    (entry) => record(record(fiddle.skills)[entry.id]).name === entry.value,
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
  validate(
    "cosmetic exclusion",
    cosmeticExclusions(fiddle),
    ids(assets),
    (entry) =>
      lookup(assets, entry.id)?.default_unlocked === true ||
      (entry.id.startsWith("baby_back_") && lookup(assets, entry.id)?.name !== ""),
  );
  const misc = record(fiddle.misc);
  const price = record(misc.wishing_well).low_price;
  if (typeof price !== "number" || !Number.isFinite(price)) {
    throw new TypeError("Missing native wishing well low price");
  }
  validate("items", reviewedSourceEntries(getItemOverrides(price)), ids(items));
  validate("items", reviewedSourceEntries(ITEM_SOURCE_REPLACEMENTS), ids(items));
  validate("item exclusion", ITEM_EXCLUSION_ENTRIES, ids(items));
  validate("cosmetics", reviewedSourceEntries(COSMETIC_OVERRIDES), ids(assets));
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
