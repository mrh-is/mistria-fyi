import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { Season, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import {
  expectOneOf,
  optionalNumber,
  optionalString,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { toVillagerId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface VillagerExtraction {
  /** The game's `icon_sprite` name per villager, keyed by villager ID. See {@link VillagerIconSpriteIndex}. */
  readonly iconSpritesByVillagerId: VillagerIconSpriteIndex;
  /** Per-locale `villagers` name chunks, written to `src/lib/data/locales/<tag>/villagers.json`. */
  readonly localeNames: Readonly<Record<LocaleCode, Readonly<Record<VillagerId, string>>>>;
  /** The structural villager records. Player-facing names live in {@link localeNames}, not here. */
  readonly villagers: TrackerData["villagers"];
}

/**
 * The game's `icon_sprite` name per villager, keyed by villager ID. Used only to locate the source
 * PNG during sprite extraction; the final `Villager` in `tracker-data.json` has no icon field, since
 * sprite URLs are resolved from the villager ID itself (see `src/lib/sprites/sprite-url.ts`).
 */
type VillagerIconSpriteIndex = Readonly<Record<string, string>>;

interface RawVillagerRecord {
  readonly birthday: { readonly day: number; readonly season: Season };
  readonly dateable: boolean;
  readonly iconSprite?: string;
  readonly id: string;
  readonly name: string;
}

/**
 * Builds only the villager icon-sprite index, with no localization lookup and no disk reads beyond
 * `fiddle` itself. Lets sprite-only pipeline runs work directly off `assets.zip` (see
 * `pnpm run pipeline -- <path> --villager-sprites-only` in `pipeline/README.md`), where per-locale name
 * files aren't available without a full on-disk asset extraction.
 */
const extractVillagerIconSprites = (fiddle: ParsedGameData): VillagerIconSpriteIndex => {
  const iconSpritesByVillagerId: Mutable<VillagerIconSpriteIndex> = {};
  for (const record of collectVillagerRecords(fiddle)) {
    if (!hasText(record.iconSprite)) {
      throw new Error(`Missing icon_sprite for villager "${record.id}"`);
    }
    iconSpritesByVillagerId[record.id] = record.iconSprite;
  }
  return iconSpritesByVillagerId;
};

const addVillagerData = (
  record: RawVillagerRecord,
  result: Stateful<VillagerExtraction["villagers"]>,
  iconSpritesByVillagerId: Mutable<VillagerIconSpriteIndex>,
): void => {
  result[toVillagerId(record.id)] = {
    birthday: record.birthday,
    ...(record.dateable ? { dateable: record.dateable } : {}),
  };
  if (hasText(record.iconSprite)) {
    iconSpritesByVillagerId[record.id] = record.iconSprite;
  }
};

const setVillagerLocaleNames = (
  record: RawVillagerRecord,
  localizer: Localizer,
  localeNames: Mutable<VillagerExtraction["localeNames"]>,
): void => {
  const { values } = localizer.localizeField({
    category: "npcs",
    classification: "localizable",
    englishValue: record.name,
    field: "name",
    id: record.id,
  });

  for (const locale of LOCALE_CODES) {
    localeNames[locale][toVillagerId(record.id)] = values[locale];
  }
};

/**
 * Extracts villager records plus their per-locale display names.
 *
 * `name` is deliberately absent from the emitted {@link TrackerData} records: a field that doesn't
 * exist on the type is the guardrail against rendering untranslated data. Callers resolve names
 * through `getName("villagers", id, locale)` instead.
 */
const extractVillagers = (fiddle: ParsedGameData, localizer: Localizer): VillagerExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<VillagerId, string>>(
    LOCALE_CODES,
    () => ({}),
  );

  const records = collectVillagerRecords(fiddle, false);
  const result: Record<VillagerId, TrackerData["villagers"][VillagerId]> = {};
  const iconSpritesByVillagerId: VillagerIconSpriteIndex = {};

  for (const record of records) {
    addVillagerData(record, result, iconSpritesByVillagerId);
    setVillagerLocaleNames(record, localizer, localeNames);
  }

  console.log(`  Villagers: ${records.length}`);
  return { iconSpritesByVillagerId, localeNames, villagers: result };
};

const readVillagerRecord = (
  { id, name, day, season }: Readonly<{ day: number; id: string; name: string; season: string }>,
  rawVillager: Readonly<Record<string, unknown>>,
  requireIconSprite: boolean,
): RawVillagerRecord => {
  const iconSprite = optionalString(rawVillager, "icon_sprite");
  if (requireIconSprite && !hasText(iconSprite)) {
    throw new Error(`Missing icon_sprite for villager "${id}"`);
  }

  return {
    birthday: {
      day,
      season: expectOneOf(SEASONS, season, `npcs.${id}.birthday.season`),
    },
    dateable: rawVillager.dateable === true,
    iconSprite,
    id,
    name,
  };
};

/**
 * Walks `fiddle.npcs` once, applying every villager's acceptance rules (present name, valid
 * birthday, and optionally required `icon_sprite`). Shared by {@link extractVillagers} and
 * {@link extractVillagerIconSprites} so both agree on exactly which IDs count as real villagers.
 */
const collectVillagerRecords = (
  fiddle: ParsedGameData,
  requireIconSprite = true,
): RawVillagerRecord[] => {
  // "npcs" here is the game's own asset folder / localization key namespace, not our naming.
  const npcs = tableAt(fiddle, "npcs");
  if (!npcs) {
    return [];
  }

  const records: RawVillagerRecord[] = [];
  const addVillager = (id: string, rawVillager: Readonly<Record<string, unknown>>): void => {
    const name = optionalString(rawVillager, "name");
    if (!hasText(name)) {
      return;
    }

    const birthday = tableAt(rawVillager, "birthday");
    const season = optionalString(birthday, "season");
    const day = optionalNumber(birthday, "day");
    if (season === undefined || day === undefined) {
      return;
    }

    records.push(readVillagerRecord({ day, id, name, season }, rawVillager, requireIconSprite));
  };
  for (const [id, rawVillager] of tableEntries(npcs)) {
    addVillager(id, rawVillager);
  }
  return records;
};

export { extractVillagerIconSprites, extractVillagers };
export type { VillagerExtraction, VillagerIconSpriteIndex };
