import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordFromKeys } from "#lib/utils/record.js";

import {
  expectArray,
  expectNonEmptyString,
  expectRecord,
  expectRecordArray,
  optionalNumber,
  optionalString,
  tableAt,
} from "../data-shapes.js";
import { toCosmeticId, toItemId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { RANK_ENGLISH_NAMES } from "../overrides/ordinal-names.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

const DEFAULT_LEVELS_PER_RANK = 10;

interface TownRankExtraction {
  readonly localeNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>;
  readonly townRanks: TrackerData["renown"]["townRanks"];
}

type RenownReward = TrackerData["renown"]["rewards"][number];

const readSingleReward = (
  reward: ReturnType<typeof expectRecord>,
  context: Parameters<typeof expectRecord>[1],
): RenownReward | undefined => {
  const { cosmetic, item, purse } = reward;
  if (typeof purse === "number" && Number.isSafeInteger(purse) && purse > 0) {
    return { amount: purse, type: "money" };
  }
  if (Object.hasOwn(reward, "item")) {
    return { itemId: toItemId(expectNonEmptyString(item, context)), type: "item" };
  }
  if (Object.hasOwn(reward, "cosmetic")) {
    return {
      cosmeticId: toCosmeticId(expectNonEmptyString(cosmetic, context)),
      type: "cosmetic",
    };
  }
  return undefined;
};

const extractRenownReward = (
  rawReward: unknown,
  level: number,
  sourcePath: string,
): RenownReward => {
  const context = { fieldPath: `renown reward at level ${level}`, sourcePath };
  const reward = expectRecord(rawReward, context);
  if (Object.keys(reward).length === 1) {
    const parsed = readSingleReward(reward, context);
    if (parsed) {
      return parsed;
    }
  }
  throw new Error(`Unrecognized renown reward at level ${level} in ${sourcePath}`);
};

const extractRenownRewards = (
  fiddle: ParsedGameData,
  maxLevel: number,
): TrackerData["renown"]["rewards"] => {
  const renown = tableAt(fiddle, "renown");
  if (!renown) {
    return [];
  }

  const sourcePath = sourceFileFor(fiddle, "renown");
  const rewards = expectArray(renown.rewards, { fieldPath: "renown.rewards", sourcePath });
  if (rewards.length > maxLevel) {
    throw new Error(`Unexpected renown reward at level ${maxLevel + 1} in ${sourcePath}`);
  }

  return Array.from({ length: maxLevel }, (_value, index) =>
    extractRenownReward(rewards[index], index + 1, sourcePath),
  );
};

const readRanks = (fiddle: ParsedGameData, renown: NonNullable<ReturnType<typeof tableAt>>) => {
  const sourceFile = sourceFileFor(fiddle, "renown");
  return expectRecordArray(renown.ranks, {
    fieldPath: "renown.ranks",
    sourcePath: sourceFile,
  });
};

const extractTownRanks = (fiddle: ParsedGameData, localizer: Localizer): TownRankExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<string, string>>(LOCALE_CODES, () => ({}));
  const renown = tableAt(fiddle, "renown");
  if (!renown) {
    return { localeNames, townRanks: [] };
  }

  const levelsPerRank = optionalNumber(renown, "levels_per_rank") ?? DEFAULT_LEVELS_PER_RANK;

  const rawRanks = readRanks(fiddle, renown);

  // The game uses N-1 full ranks + 1 cap rank at the ceiling level
  const maxLevel = (rawRanks.length - 1) * levelsPerRank;
  const townRanks: TrackerData["renown"]["townRanks"] = rawRanks.map((rank, index) => {
    const name = optionalString(rank, "name");
    if (!hasText(name)) {
      throw new Error(`Town rank at ordinal ${index} has no English name`);
    }
    const { values } = localizer.localizeField({
      category: "renown/ranks",
      classification: "localizable",
      englishValue: name,
      expectedEnglishValue: RANK_ENGLISH_NAMES[index],
      field: "name",
      id: index.toString(),
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][index.toString()] = values[locale];
    }
    return {
      levels: {
        end: Math.min((index + 1) * levelsPerRank - 1, maxLevel),
        start: index * levelsPerRank,
      },
    };
  });

  console.log(`  Town ranks: ${townRanks.length} ranks, ${levelsPerRank} levels per rank`);
  return { localeNames, townRanks };
};

export { extractRenownRewards, extractTownRanks };
export type { TownRankExtraction };
