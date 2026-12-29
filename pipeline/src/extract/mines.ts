import type { MonsterId } from "#lib/types/acquisition.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  MineSeal,
  MinesBiome,
  MinesBiomeId,
  Spell,
  SpellId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { lookup, recordFromKeys } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import {
  expectNonEmptyString,
  expectRecordArray,
  optionalNumber,
  optionalString,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { minesBiomeId } from "../extractor-helpers.js";
import { toMineSealId, toMonsterId, toQuestId, toSpellId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { MINE_SEAL_FLOORS, SEALS_OFF_THE_FLOORS } from "../overrides/game-facts.js";
import { BIOME_ENGLISH_NAMES } from "../overrides/ordinal-names.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface MinesExtraction {
  readonly biomeLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<MinesBiomeId, string>>>>;
  readonly mines: TrackerData["mines"];
  readonly spellLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<SpellId, string>>>>;
}

const readFloorSeal = (
  [id, seal]: readonly [string, Readonly<Record<string, unknown>>],
  sourcePath: string,
): MineSeal => {
  const floor = lookup(MINE_SEAL_FLOORS, id);
  if (floor === undefined) {
    throw new TypeError(`No mine floor recorded for seal ${id}`);
  }
  const { stage } = seal;
  if (typeof stage !== "number" || !Number.isInteger(stage) || stage < 0) {
    throw new TypeError(`Expected numeric stage for seal ${id} in ${sourcePath}`);
  }
  const questId = toQuestId(
    expectNonEmptyString(seal.quest, {
      entityId: `seals.${id}`,
      fieldPath: "quest",
      sourcePath,
    }),
  );
  return { floor, id: toMineSealId(id), questId, stage };
};

/** Each seal on a mine floor, in floor order. A seal with no known floor throws. */
const extractSeals = (fiddle: ParsedGameData): MineSeal[] => {
  const raw = tableAt(fiddle, "seals");
  if (!raw) {
    throw new TypeError("Missing seals table");
  }
  const sourcePath = sourceFileFor(fiddle, "seals");
  const seals: MineSeal[] = [];
  const floorSeals = tableEntries(raw).filter(([id]) => !SEALS_OFF_THE_FLOORS.has(id));
  for (const [id, seal] of floorSeals) {
    seals.push(readFloorSeal([id, seal], sourcePath));
  }
  return seals.toSorted((left, right) => left.floor - right.floor);
};

const collectMonsterVotes = (
  rawBiomes: readonly Readonly<Record<string, unknown>>[],
  biomes: readonly MinesBiome[],
  add: (monster: MonsterId, biome: MinesBiomeId) => void,
): void => {
  for (const [index, biome] of rawBiomes.entries()) {
    const votes = tableAt(biome, "votes");
    for (const kind of ["enemy", "mini_boss_enemy"]) {
      const context = { fieldPath: `biomes[${index}].votes.${kind}`, sourcePath: "dungeons" };
      for (const { object } of expectRecordArray(votes?.[kind] ?? [], context)) {
        add(toMonsterId(object), biomes[index].id);
      }
    }
  }
};

const extractMonsterBiomes = (
  rawBiomes: readonly Readonly<Record<string, unknown>>[],
  biomes: readonly MinesBiome[],
  monsters: Readonly<Record<string, unknown>> | undefined,
): TrackerData["mines"]["monsters"] => {
  const spawns = new Map<MonsterId, { biomes: Mutable<NonEmptyArray<MinesBiomeId>> }>();
  const add = (monster: MonsterId, biome: MinesBiomeId): void => {
    const existing = spawns.get(monster);
    if (!existing) {
      spawns.set(monster, { biomes: [biome] });
    } else if (!existing.biomes.includes(biome)) {
      existing.biomes.push(biome);
    }
  };

  collectMonsterVotes(rawBiomes, biomes, add);
  const addSapChildren = (parent: string, sap: Readonly<Record<string, unknown>>): void => {
    const child = optionalString(sap, "sap_children_species");
    if (!hasText(child)) {
      return;
    }
    for (const biome of spawns.get(toMonsterId(parent))?.biomes ?? []) {
      add(toMonsterId(child), biome);
    }
  };
  for (const [parent, sap] of tableEntries(tableAt(monsters, "sap"))) {
    addSapChildren(parent, sap);
  }
  return Object.fromEntries(spawns);
};

const readBiomeFloors = (
  rawBiomes: readonly Readonly<Record<string, unknown>>[],
  index: number,
  { sourceFile, maxFloors }: Readonly<{ maxFloors: number; sourceFile: string }>,
) => {
  const start = rawBiomes[index].floor;
  if (typeof start !== "number" || !Number.isInteger(start) || start < 1) {
    throw new TypeError(`Expected numeric floor for dungeons.biomes[${index}] in ${sourceFile}`);
  }
  const nextFloor = rawBiomes[index + 1]?.floor;
  if (
    index + 1 < rawBiomes.length &&
    (typeof nextFloor !== "number" || !Number.isInteger(nextFloor) || nextFloor < 1)
  ) {
    throw new TypeError(
      `Expected numeric floor for dungeons.biomes[${index + 1}] in ${sourceFile}`,
    );
  }
  const end = typeof nextFloor === "number" ? nextFloor - 1 : maxFloors;
  return { end, start };
};

const readBiomeTables = (fiddle: ParsedGameData, dungeons: ReturnType<typeof tableAt>) => {
  const dungeonsInner = tableAt(dungeons, "dungeons");
  const misc = tableAt(dungeons, "misc");
  const maxFloors = optionalNumber(misc, "max_floors");
  if (typeof maxFloors !== "number") {
    throw new TypeError("Missing numeric dungeons.misc.max_floors");
  }

  const sourceFile = sourceFileFor(fiddle, "dungeons.dungeons.biomes");
  const rawBiomes = expectRecordArray(dungeonsInner?.biomes, {
    fieldPath: "dungeons.biomes",
    sourcePath: sourceFile,
  });
  return { maxFloors, rawBiomes, sourceFile };
};

const localizeBiomes = (
  { maxFloors, rawBiomes, sourceFile }: DeepReadonly<ReturnType<typeof readBiomeTables>>,
  localizer: Localizer,
  biomeLocaleNames: Mutable<MinesExtraction["biomeLocaleNames"]>,
): MinesBiome[] =>
  rawBiomes.map((rawBiome, index) => {
    const name = expectNonEmptyString(rawBiome.name, {
      entityId: `dungeons.biomes[${index}]`,
      fieldPath: "name",
      sourcePath: sourceFile,
    });
    const floors = readBiomeFloors(rawBiomes, index, { maxFloors, sourceFile });
    const id = minesBiomeId(name);
    const { values } = localizer.localizeField({
      category: "dungeons/dungeons/biomes",
      classification: "localizable",
      englishValue: name,
      expectedEnglishValue: BIOME_ENGLISH_NAMES[index],
      field: "name",
      id: index.toString(),
    });
    for (const locale of LOCALE_CODES) {
      biomeLocaleNames[locale][id] = values[locale];
    }
    return {
      floors,
      id,
    };
  });

const addSpell = (
  [id, spell]: readonly [string, Readonly<Record<string, unknown>>],
  { fiddle, localizer }: Readonly<{ fiddle: ParsedGameData; localizer: Localizer }>,
  {
    spells,
    spellLocaleNames,
  }: Readonly<{
    spellLocaleNames: Mutable<MinesExtraction["spellLocaleNames"]>;
    spells: Stateful<Record<SpellId, Spell>>;
  }>,
): void => {
  spells[toSpellId(id)] = {
    sources: [],
  };
  const name = expectNonEmptyString(spell.name, {
    entityId: `spells.${id}`,
    fieldPath: "name",
    sourcePath: sourceFileFor(fiddle, `spells.${id}`),
  });
  const { values } = localizer.localizeField({
    category: "spells",
    classification: "localizable",
    englishValue: name,
    field: "name",
    id,
  });
  for (const locale of LOCALE_CODES) {
    spellLocaleNames[locale][toSpellId(id)] = values[locale];
  }
};

const extractSpells = (
  fiddle: ParsedGameData,
  spellsData: ReturnType<typeof tableAt>,
  localizer: Localizer,
) => {
  const spells: Record<SpellId, Spell> = {};
  const spellLocaleNames = recordFromKeys<LocaleCode, Record<SpellId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  if (spellsData) {
    for (const [id, spell] of tableEntries(spellsData)) {
      addSpell([id, spell], { fiddle, localizer }, { spellLocaleNames, spells });
    }
  }
  return { spellLocaleNames, spells };
};

const extractMines = (fiddle: ParsedGameData, localizer: Localizer): MinesExtraction => {
  const biomeLocaleNames = recordFromKeys<LocaleCode, Record<MinesBiomeId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const dungeons = tableAt(fiddle, "dungeons");
  const spellsData = tableAt(fiddle, "spells");

  const { maxFloors, rawBiomes, sourceFile } = readBiomeTables(fiddle, dungeons);
  const biomes = localizeBiomes({ maxFloors, rawBiomes, sourceFile }, localizer, biomeLocaleNames);
  const { spells, spellLocaleNames } = extractSpells(fiddle, spellsData, localizer);
  console.log(
    `  Mines: ${biomes.length} biomes, ${biomes.at(-1)?.floors.end ?? 0} max floors, ${Object.keys(spells).length} spells`,
  );
  return {
    biomeLocaleNames,
    mines: {
      biomes,
      monsters: extractMonsterBiomes(rawBiomes, biomes, tableAt(fiddle, "monsters")),
      seals: extractSeals(fiddle),
      spells,
    },
    spellLocaleNames,
  };
};

export { extractMines };
export type { MinesExtraction };
