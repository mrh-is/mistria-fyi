import type { Brand } from "valibot";

import type { LocaleCode } from "#lib/types/locale.js";
import type {
  AlmanacEntry,
  AnimalId,
  AnimalVariantId,
  CosmeticId,
  DateId,
  FestivalId,
  ItemId,
  LocationId,
  MinesBiomeId,
  MountAppearanceId,
  PerkId,
  PetCosmeticSetId,
  PetSkinId,
  QuestId,
  RecipeId,
  SkillId,
  SpellId,
  StoreId,
  TreasureChestTierId,
  VillagerId,
} from "#lib/types/tracker-data.js";

type AnimalNameId = Brand<"AnimalNameId"> & string;

/**
 * Categories whose player-facing names live in per-locale chunks, not in `tracker-data.json`.
 * Every named category is migrated; none carries an inline `name` field on its `tracker-data` type.
 */
const NAME_CHUNKS = [
  "animals",
  "cosmetics",
  "cosmetics/subcategories",
  "dates",
  "festivals",
  "items",
  "locations",
  "mines",
  "mount",
  "museum_wings",
  "perks",
  "pets/cosmetic_sets",
  "pets/skins",
  "quests",
  "recipes",
  "skills",
  "spells",
  "stores",
  "town-ranks",
  "treasure-chest-tiers",
  "ui",
  "villagers",
] as const;
type NameChunk = (typeof NAME_CHUNKS)[number];

interface LocalizedCategoryId {
  readonly animals: AnimalNameId;
  readonly cosmetics: CosmeticId;
  readonly "cosmetics/subcategories": string;
  readonly dates: DateId;
  readonly festivals: FestivalId;
  readonly items: ItemId;
  readonly locations: LocationId;
  readonly mines: MinesBiomeId;
  readonly mount: MountAppearanceId;
  readonly museum_wings: string;
  readonly perks: PerkId;
  readonly "pets/cosmetic_sets": PetCosmeticSetId;
  readonly "pets/skins": PetSkinId;
  readonly quests: QuestId;
  readonly recipes: RecipeId;
  readonly skills: SkillId;
  readonly spells: SpellId;
  readonly stores: StoreId;
  readonly "town-ranks": string;
  readonly "treasure-chest-tiers": TreasureChestTierId;
  /** Game UI vocabulary keyed by `misc_local` key: almanac categories, `tier_<n>`, etc. */
  readonly ui: string;
  readonly villagers: VillagerId;
}
type NameChunkContents = Readonly<Partial<Record<string, string>>>;

/**
 * Every generated chunk, keyed `./locales/<locale>/<category>.json`, as a lazy loader. Each chunk
 * becomes its own code-split module, so a route only fetches the categories it renders, in the
 * locale it renders them, rather than every category in all 8 locales on every page load (the
 * eager baseline was ~2 MB raw once items migrated).
 *
 * {@link getName} and {@link getNameTable} stay synchronous — components resolve names inside
 * `$derived` expressions, which can't await — and read from {@link chunks}, which
 * {@link loadNames} populates. A route's `load()` awaits the chunks its page needs before the
 * page renders; sitewide search awaits every category on first open.
 */
const chunkLoaders: Partial<Record<string, () => Promise<NameChunkContents>>> =
  import.meta.glob<NameChunkContents>("./locales/**/*.json", { import: "default" });

/** Resolved chunks, keyed `<locale>/<category>`. Shared across SSR requests: it's an immutable cache. */
const chunks = new Map<string, NameChunkContents>();
/** One in-flight or settled load per chunk key, so concurrent callers share a single import. */
const chunkLoads = new Map<string, Promise<void>>();
const collators = new Map<LocaleCode, Intl.Collator>();

/** Path-qualified keys mirror the nested ranching localization paths, preventing cross-species ID collisions. */
const animalNameId = (
  animalId: AnimalId,
  section: "core" | "cosmetics" | "variants",
  id?: AnimalVariantId | CosmeticId,
): AnimalNameId =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one place that builds these IDs; getName throws for one its chunk lacks
  `${animalId}/${section}${id === undefined ? "" : `/${id}`}` as AnimalNameId;

/**
 * Resolves an entity's display name in `locale`. The pipeline fills every locale's chunk with
 * English for any key the game doesn't translate, so each chunk is key-complete and there is no
 * runtime English fallback: a missing entry is a data bug and throws.
 *
 * `locale` is always an explicit argument sourced from route `load()` data. It is deliberately not
 * read from module-level state: SSR on Cloudflare Workers serves concurrent requests in different
 * locales from one module instance.
 */
const getName = <Category extends NameChunk>(
  category: Category,
  id: LocalizedCategoryId[Category],
  locale: LocaleCode,
): string => {
  const name = readChunk(locale, category)[id];
  if (name !== undefined) {
    return name;
  }

  throw new Error(`No "${category}" name for id "${id}" in locale "${locale}"`);
};

/**
 * The distinct names of an almanac entry's members in `locale`, the canonical member's first. One
 * entry can hold differently named items (a single & double bed share a recipe), and each name
 * should find the entry.
 */
const getAlmanacEntryNames = (entry: AlmanacEntry, locale: LocaleCode): string[] => [
  ...new Set(entry.itemIds.map((id) => getName("items", id, locale))),
];

/** The whole `category` chunk for `locale`. Use for bulk lookups (sorting, search). */
const getNameTable = <Category extends NameChunk>(
  category: Category,
  locale: LocaleCode,
): Readonly<Record<LocalizedCategoryId[Category], string>> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the pipeline writes every ID of a category into its chunk
  readChunk(locale, category) as Readonly<Record<LocalizedCategoryId[Category], string>>;

/** Whether every chunk {@link loadNames} would fetch for these arguments is already resident. */
const hasNames = (locale: LocaleCode, categories: readonly NameChunk[]): boolean =>
  categories.every((category) => chunks.has(chunkKey(locale, category)));

/**
 * Loads `categories` for `locale`, caching each chunk for the session. Resolves once every
 * synchronous {@link getName} call for those categories in that locale can succeed. Repeat calls
 * for already-loaded chunks resolve immediately without a second fetch. Only `locale` is fetched:
 * search, which matches English terms too, loads `"en"` explicitly.
 */
const loadNames = async (locale: LocaleCode, categories: readonly NameChunk[]): Promise<void> => {
  await Promise.all(categories.map((category) => loadChunk(locale, category)));
};

/**
 * A memoized `Intl.Collator` for `locale`, used wherever localized names are sorted or compared.
 * The cache is keyed by locale and holds immutable collators, so it carries no ambient locale
 * state between concurrent SSR requests.
 */
const nameCollator = (locale: LocaleCode): Intl.Collator => {
  const cached = collators.get(locale);
  if (cached) {
    return cached;
  }

  const collator = new Intl.Collator(locale, { sensitivity: "base", usage: "sort" });
  collators.set(locale, collator);
  return collator;
};

const chunkKey = (locale: LocaleCode, category: string): string => `${locale}/${category}`;

const chunkPath = (locale: LocaleCode, category: NameChunk): string =>
  `./locales/${locale}/${category}.json`;

/** A failed import must not poison the cache: drop it so the next caller retries the fetch. */
const dropFailedLoad = async (key: string, load: Promise<void>): Promise<void> => {
  try {
    await load;
  } catch {
    chunkLoads.delete(key);
  }
};

const loadChunk = (locale: LocaleCode, category: NameChunk): Promise<void> => {
  const key = chunkKey(locale, category);
  const loader = chunkLoaders[chunkPath(locale, category)];
  if (!loader) {
    return Promise.reject(new Error(`The pipeline generated no name chunk "${key}"`));
  }

  let load = chunkLoads.get(key);
  if (!load) {
    load = (async () => {
      chunks.set(key, await loader());
    })();
    chunkLoads.set(key, load);
    void dropFailedLoad(key, load);
  }
  return load;
};

/**
 * The resident chunk for `locale`/`category`. The pipeline generates every category for every
 * locale, so a missing chunk file is a data bug. A chunk that exists but hasn't been loaded is a
 * programming error — the route's `load()` forgot to await it — and throws rather than silently
 * degrading.
 */
const readChunk = (locale: LocaleCode, category: NameChunk): NameChunkContents => {
  const key = chunkKey(locale, category);
  const chunk = chunks.get(key);
  if (chunk) {
    return chunk;
  }
  if (!(chunkPath(locale, category) in chunkLoaders)) {
    throw new Error(`The pipeline generated no name chunk "${key}"`);
  }
  throw new Error(
    `Name chunk "${key}" is not loaded; await loadNames("${locale}", ["${category}"]) before resolving names`,
  );
};

export {
  animalNameId,
  getAlmanacEntryNames,
  getName,
  getNameTable,
  hasNames,
  loadNames,
  NAME_CHUNKS,
  nameCollator,
};
export type { AnimalNameId, LocalizedCategoryId, NameChunk };
