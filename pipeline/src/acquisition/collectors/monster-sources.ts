import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { childTables, optionalField, tableAt, tablesIn } from "../../data-shapes.js";
import { toCosmeticId, toItemId, toMonsterId, toPetCosmeticSetId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const addEnemyVotes = (candidates: unknown, spawnedMonsterIds: Mutable<Set<string>>): void => {
  for (const candidate of tablesIn(candidates)) {
    const monsterId = candidate.object;
    if (typeof monsterId === "string") {
      spawnedMonsterIds.add(monsterId);
    }
  }
};

const addBiomeSpawnsToSet = (
  rawBiomes: readonly unknown[],
  spawnedMonsterIds: Mutable<Set<string>>,
): void => {
  const addBiomeSpawns = (rawBiome: Readonly<Record<string, unknown>>): void => {
    const { votes } = rawBiome;
    if (!isRecord(votes)) {
      return;
    }

    const enemyVotes = Object.entries(votes).filter(([voteKind]) => voteKind.endsWith("enemy"));
    for (const [, candidates] of enemyVotes) {
      addEnemyVotes(candidates, spawnedMonsterIds);
    }
  };
  for (const rawBiome of tablesIn(rawBiomes)) {
    addBiomeSpawns(rawBiome);
  }
};

const collectSpawnedMonsterIds = (fiddle: ParsedGameData): Set<string> => {
  const dungeons = tableAt(fiddle, "dungeons");
  const dungeonData = tableAt(dungeons, "dungeons");
  const rawBiomes = dungeonData?.biomes;
  if (!Array.isArray(rawBiomes)) {
    throw new TypeError("Expected dungeons.dungeons.biomes to be an array");
  }

  const spawnedMonsterIds = new Set<string>();

  addBiomeSpawnsToSet(rawBiomes, spawnedMonsterIds);

  if (spawnedMonsterIds.size === 0) {
    throw new Error("No monster IDs found in dungeons.dungeons.biomes");
  }
  return spawnedMonsterIds;
};

interface MonsterDropTargets {
  readonly accumulator: Stateful<SourceAccumulator<"items">>;
  readonly cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">> | undefined;
  readonly petCosmeticAccumulator: Stateful<SourceAccumulator<"petCosmetics">> | undefined;
}

const addMonsterDrop = (
  drop: Readonly<Record<string, unknown>>,
  monsterId: string,
  { accumulator, cosmeticAccumulator, petCosmeticAccumulator }: MonsterDropTargets,
): void => {
  const itemId = optionalField(drop, "item", toItemId);
  if (itemId !== undefined) {
    accumulator.add(itemId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
  const cosmeticId = optionalField(drop, "cosmetic", toCosmeticId);
  if (cosmeticId !== undefined && cosmeticAccumulator) {
    cosmeticAccumulator.add(cosmeticId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
  const petCosmeticId = optionalField(drop, "pet_cosmetic", toPetCosmeticSetId);
  if (petCosmeticId !== undefined && petCosmeticAccumulator) {
    petCosmeticAccumulator.add(petCosmeticId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
};

const collectSpawnedMonsterDrops = (
  monsters: Readonly<Record<string, unknown>>,
  spawnedMonsterIds: ReadonlySet<string>,
  targets: MonsterDropTargets,
): void => {
  for (const [, monstersOfType] of childTables(monsters)) {
    const spawnedMonsters = childTables(monstersOfType).filter(
      ([monsterId]) => monsterId !== "default" && spawnedMonsterIds.has(monsterId),
    );
    for (const [monsterId, monster] of spawnedMonsters) {
      const drops = Array.isArray(monster.drops) ? monster.drops : [];

      for (const drop of tablesIn(drops)) {
        addMonsterDrop(drop, monsterId, targets);
      }
    }
  }
};

const collectMonsterDropSources = (fiddle: ParsedGameData, targets: MonsterDropTargets): void => {
  const monsters = tableAt(fiddle, "monsters");
  if (!monsters || Object.keys(monsters).length === 0) {
    return;
  }

  // Mines vote tables are the source of truth for monster drops; non-Mines monsters are excluded.
  // In 1.0.8, these variants have drops but no Mines spawns:
  // mistrilclod, rockclod_purple, and sapling_orange_mini.
  const spawnedMonsterIds = collectSpawnedMonsterIds(fiddle);

  collectSpawnedMonsterDrops(monsters, spawnedMonsterIds, targets);
};

export { collectMonsterDropSources };
