import { getName, getNameTable } from "#lib/data/names.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { LocationId, PetSkinId } from "#lib/types/tracker-data.js";
import { recordFromKeys, recordMap } from "#lib/utils/record.js";

type NameMessage = () => string;
type VariantMessage = (monster: string) => string;

/**
 * Source locations the game never names: the farm, the Mines as a whole, & the dungeon have no
 * `locations/<id>/name` key, so these are interim machine translations. Every other location
 * reads the pipeline's `locations` chunk.
 */
const UNNAMED_LOCATION_MESSAGES = {
  dungeon: () => /* @wc-include */ "the dungeon",
  farm: () => /* @wc-include */ "your farm",
  mines: () => /* @wc-include */ "the Mines",
} satisfies Record<string, NameMessage>;

/** Water types have no game name at all, so these are interim machine translations. */
const WATER_MESSAGES = {
  ocean: () => "Ocean",
  pond: () => "Pond",
  river: () => "River",
} satisfies Record<string, NameMessage>;

/** Locations a source names through the game's own `locations` chunk. */
const GAME_NAMED_LOCATIONS = [
  "beach",
  "beach_secret",
  "bell_tower_f1",
  "deep_woods",
  "eastern_road",
  "haydens_farm",
  "narrows",
  "western_ruins",
] as const;

const VARIANT_MESSAGES = {
  blue: (monster) => /* @wc-include */ `${monster} (blue)`,
  cool: (monster) => /* @wc-include */ `${monster} (cool)`,
  copper: (monster) => /* @wc-include */ `${monster} (copper)`,
  gold: (monster) => /* @wc-include */ `${monster} (gold)`,
  green: (monster) => /* @wc-include */ `${monster} (green)`,
  iron: (monster) => /* @wc-include */ `${monster} (iron)`,
  mistril: (monster) => /* @wc-include */ `${monster} (mistril)`,
  orange: (monster) => /* @wc-include */ `${monster} (orange)`,
  orange_mini: (monster) => `${monster} (small orange)`,
  pink: (monster) => /* @wc-include */ `${monster} (pink)`,
  purple: (monster) => /* @wc-include */ `${monster} (purple)`,
  red: (monster) => /* @wc-include */ `${monster} (red)`,
  silver: (monster) => /* @wc-include */ `${monster} (silver)`,
} satisfies Record<string, VariantMessage>;

/**
 * Brands a literal as a pet skin id.
 */
const skin = (id: string): PetSkinId =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- source-names.test.ts checks every ID used here against the `pets/skins` names
  id as PetSkinId;

/**
 * Each monster's family, named by the pet skin the game translates for it, plus the color or
 * material variant that tells family members apart. The game has no full monster name: since 1.0.7
 * a `pets.toml` variant carries only a bare qualifier (“Copper”, “Default”) shown under its pet
 * kind, and three monsters have no variant at all. Every locale composes the name instead.
 */
interface MonsterFamily {
  readonly family: PetSkinId;
  readonly variant?: keyof typeof VARIANT_MESSAGES;
}

const MONSTER_FAMILIES = {
  bat: { family: skin("essence_bat") },
  bat_blue: { family: skin("essence_bat"), variant: "blue" },
  cat: { family: skin("lava_cat") },
  cat_void: { family: skin("void_cat") },
  copperclod: { family: skin("oreclod"), variant: "copper" },
  enchantern: { family: skin("enchantern") },
  enchantern_blue: { family: skin("enchantern"), variant: "blue" },
  goldclod: { family: skin("oreclod"), variant: "gold" },
  griffin_statue: { family: skin("griffin_statue") },
  ironclod: { family: skin("oreclod"), variant: "iron" },
  mimic: { family: skin("mimic") },
  mistrilclod: { family: skin("oreclod"), variant: "mistril" },
  mushroom: { family: skin("mushroom") },
  mushroom_blue: { family: skin("mushroom"), variant: "blue" },
  mushroom_green: { family: skin("mushroom"), variant: "green" },
  mushroom_purple: { family: skin("mushroom"), variant: "purple" },
  rock_stack: { family: skin("rock_stack") },
  rockclod: { family: skin("rockclod") },
  rockclod_blue: { family: skin("rockclod"), variant: "blue" },
  rockclod_green: { family: skin("rockclod"), variant: "green" },
  rockclod_purple: { family: skin("rockclod"), variant: "purple" },
  rockclod_red: { family: skin("rockclod"), variant: "red" },
  sapling: { family: skin("sapling") },
  sapling_blue: { family: skin("sapling"), variant: "blue" },
  sapling_cool: { family: skin("sapling"), variant: "cool" },
  sapling_orange: { family: skin("sapling"), variant: "orange" },
  sapling_orange_mini: { family: skin("sapling"), variant: "orange_mini" },
  sapling_pink: { family: skin("sapling"), variant: "pink" },
  sapling_purple: { family: skin("sapling"), variant: "purple" },
  silverclod: { family: skin("oreclod"), variant: "silver" },
  spirit: { family: skin("flame_spirit") },
  spirit_purple: { family: skin("flame_spirit"), variant: "purple" },
  stalagmite: { family: skin("stalagmite") },
  stalagmite_green: { family: skin("stalagmite"), variant: "green" },
  stalagmite_purple: { family: skin("stalagmite"), variant: "purple" },
  tome: { family: skin("flying_tome") },
} satisfies Record<string, MonsterFamily>;

/** The monster ids named by {@link MONSTER_FAMILIES}. */
type NamedMonsterId = keyof typeof MONSTER_FAMILIES;
type NamedLocationId =
  | "bell_tower_f2"
  | (typeof GAME_NAMED_LOCATIONS)[number]
  | keyof typeof UNNAMED_LOCATION_MESSAGES;
type NamedWaterType = keyof typeof WATER_MESSAGES;

/** Farm animal names, keyed by animal id (`animals` chunk). */
const buildAnimalNames = (locale: LocaleCode): Partial<Record<string, string>> => {
  const table = getNameTable("animals", locale) as Partial<Record<string, string>>;
  return Object.fromEntries(
    Object.entries(table)
      .filter(([key]) => key.endsWith("/core"))
      .map(([key, name]) => [key.slice(0, -"/core".length), name]),
  );
};

/**
 * Location names only appear mid-sentence (“Dig up at {locations}”). English game names lead with
 * a capitalized article (“The Beach”), so it's lowercased to read “Dig up at the Beach”.
 */
const buildLocationNames = (locale: LocaleCode): Record<NamedLocationId, string> => {
  const gameNames = recordFromKeys(GAME_NAMED_LOCATIONS, (id) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own IDs; getName throws for one it doesn't name
    const name = getName("locations", id as LocationId, locale);
    return locale === "en" ? name.replace(/^The /u, "the ") : name;
  });
  return {
    ...gameNames,
    // The Bell Tower's upper floor (its hidden chest) has no `name`; it shares the building's.
    bell_tower_f2: gameNames.bell_tower_f1,
    ...inLocale(locale, () => recordMap(UNNAMED_LOCATION_MESSAGES, (message) => message())),
  };
};

/** Monster names, composed from family & variant in every locale (see {@link MonsterFamily}). */
const buildMonsterNames = (locale: LocaleCode): Record<NamedMonsterId, string> => {
  const families: Record<NamedMonsterId, MonsterFamily> = MONSTER_FAMILIES;
  return inLocale(locale, () =>
    recordMap(families, ({ family, variant }) => {
      const monster = getName("pets/skins", family, locale);
      return variant ? VARIANT_MESSAGES[variant](monster) : monster;
    }),
  );
};

const buildWaterNames = (locale: LocaleCode): Record<NamedWaterType, string> =>
  inLocale(locale, () => recordMap(WATER_MESSAGES, (message) => message()));

export { buildAnimalNames, buildLocationNames, buildMonsterNames, buildWaterNames };
export type { NamedLocationId, NamedMonsterId, NamedWaterType };
