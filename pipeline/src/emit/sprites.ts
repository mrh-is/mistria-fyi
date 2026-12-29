import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { buffer } from "node:stream/consumers";

import sharp from "sharp";
import { open } from "yauzl-promise";
import type { Entry } from "yauzl-promise";

import { hasText } from "#lib/utils/has-text.js";
import { recordKeys } from "#lib/utils/record.js";

import type { EntitySpriteCandidates, EntitySpriteKind } from "../extract/entity-sprites.js";
import { compareStrings } from "../ordering.js";
import { resolveAssetsZipPath } from "../parse/assets-zip.js";

const PNG_EXTENSION = ".png";

const ITEM_SPRITE_SEARCH_DIRS = [
  join("animations", "Item Icons"),
  join("animations", "Placeables"),
  join("animations", "Player"),
];

const VILLAGER_SPRITE_SEARCH_DIRS = [join("animations", "UI NEW", "Generic", "Icons", "NPC")];

/** Archive prefixes for a kind's search directories. Since 1.0.9, entries sit at the archive root. */
const zipSearchPrefixes = (kind: { searchDirs: readonly string[] }): string[] =>
  kind.searchDirs.map((dir) => `${dir.replaceAll("\\", "/")}/`);

// Sprites that are known to be unavailable as standard item icons.
// Each entry must have an explicit reason — the pipeline errors on any unlisted missing sprite.
const MISSING_SPRITE_OVERRIDES: Record<string, string> = {
  spr_illegal_16: "internal placeholder sprite for blacklisted/invalid items",
  spr_mob_coin: "mob currency drop, not a standard item icon",
  spr_mob_coin_large_spring: "mob currency drop, not a standard item icon",
  spr_mob_coin_medium_spring: "mob currency drop, not a standard item icon",
  spr_mob_coin_tree_main: "mob currency drop, not a standard item icon",
  spr_prop_lumber_plank_horizontal_medium_spring: "quest prop sprite (Ryis' Lumber)",
  spr_town_crate_cutscene_spring: "quest prop sprite (Balor's Crate)",
};

/** Recognizes the game's on-disk sprite filenames for one entity kind and how to file its output. */
interface SpriteKind {
  /** Returns the sprite name (filename minus `.png`) if `basename` is a sprite this kind owns. */
  matchesFilename: (basename: string) => boolean;
  /** Subdirectory of the sprites output root this kind's converted files are staged under. */
  outputSubdir: string;
  searchDirs: string[];
}

const ITEM_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) =>
    basename.startsWith("spr_ui_item_") && !basename.endsWith("_outline.png"),
  outputSubdir: "items",
  searchDirs: ITEM_SPRITE_SEARCH_DIRS,
};

const VILLAGER_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) => !basename.endsWith("_outline.png"),
  outputSubdir: "villagers",
  searchDirs: VILLAGER_SPRITE_SEARCH_DIRS,
};

interface SpriteExtractionResult {
  /** Entity-keyed output files newly staged (a sprite shared by several entities counts once each). */
  extracted: number;
  /** Game sprite names that were needed but not found in the source assets. */
  missing: string[];
  overridden: number;
  /** Entity-keyed output files already present on disk, left untouched. */
  skipped: number;
  source: "filesystem" | "zip";
  /** Newly-converted sprites, not yet written to disk. Write with {@link publishSprites}. */
  staged: StagedSprite[];
  total: number;
}

interface StagedSprite {
  data: Buffer;
  outPath: string;
}

interface SpriteDestination {
  outputDir: string;
  zipPath?: string;
}

/**
 * Converts newly-needed item sprites to webp in memory without touching `outputDir`, writing one
 * output file per item ID under `outputDir/items/` (a sprite shared by several items, e.g. Aldarian
 * artifact pairs, is converted once but staged once per item — duplicate objects are cheap and
 * simpler than deduping). Sprites already present in `outputDir` are counted as skipped and left
 * alone. Call {@link publishSprites} with the result's `staged` entries once every pipeline
 * validation has passed.
 */
const extractSprites = async (
  assetsDir: string,
  iconSpritesByItemId: Record<string, string>,
  destination: SpriteDestination,
): Promise<SpriteExtractionResult> =>
  extractSpritesForKind(
    ITEM_SPRITE_KIND,
    { assetsDir, iconSpritesByEntityId: iconSpritesByItemId },
    destination,
  );

/**
 * Converts newly-needed villager sprites to webp in memory without touching `outputDir`, writing
 * one output file per villager ID under `outputDir/villagers/`. Behaves like {@link extractSprites}
 * otherwise, including deferring writes to {@link publishSprites}.
 */
const extractVillagerSprites = async (
  assetsDir: string,
  iconSpritesByVillagerId: Record<string, string>,
  destination: SpriteDestination,
): Promise<SpriteExtractionResult> =>
  extractSpritesForKind(
    VILLAGER_SPRITE_KIND,
    { assetsDir, iconSpritesByEntityId: iconSpritesByVillagerId },
    destination,
  );

/** Where Everything's other kinds keep their icons: the item icons, then the menu art. */
// "Item Icons" includes Archaeology, home of the one reviewed cosmetic exception's artifact icon.
const ENTITY_SPRITE_SEARCH_DIRS = [join("animations", "Item Icons"), join("animations", "UI NEW")];

const ENTITY_SPRITE_KIND: SpriteKind = {
  matchesFilename: (basename) => !basename.endsWith("_outline.png"),
  outputSubdir: "",
  searchDirs: ENTITY_SPRITE_SEARCH_DIRS,
};

interface EntitySpriteExtractionResult extends SpriteExtractionResult {
  /** No-art entries naming an entity that has art, or one the tracker data doesn't have. */
  staleNoArt: string[];
}

const entityHasArtToStage = (
  {
    kind,
    id,
    names,
    name,
  }: { id: string; kind: EntitySpriteKind; name: string | undefined; names: readonly string[] },
  noArt: SpriteNoArt,
  { missing, staleNoArt }: Pick<EntitySpriteExtractionResult, "missing" | "staleNoArt">,
): boolean => {
  if (Object.hasOwn(noArt[kind] ?? {}, id)) {
    if (hasText(name)) {
      staleNoArt.push(`${kind}/${id} (has ${name})`);
    }
    return false;
  }
  if (!hasText(name)) {
    missing.push(`${kind}/${id} (${names.length > 0 ? names.join(" | ") : "no art named"})`);
    return false;
  }
  return true;
};

type SpriteNoArt = Readonly<Partial<Record<EntitySpriteKind, Readonly<Record<string, string>>>>>;

const findStaleNoArt = (
  kind: EntitySpriteKind,
  { noArt, candidates }: { candidates: EntitySpriteCandidates; noArt: SpriteNoArt },
  staleNoArt: string[],
): void => {
  const listed = noArt[kind] ?? {};
  for (const id of Object.keys(listed).toSorted(compareStrings)) {
    if (!Object.hasOwn(candidates[kind], id)) {
      staleNoArt.push(`${kind}/${id} (no such entity)`);
    }
  }
};

const visitSortedSpriteCandidates = async (
  { candidates, noArt }: { candidates: EntitySpriteCandidates; noArt: SpriteNoArt },
  staleNoArt: string[],
  stageEntity: (kind: EntitySpriteKind, id: string, names: readonly string[]) => Promise<void>,
): Promise<void> => {
  for (const kind of recordKeys(candidates).toSorted(compareStrings)) {
    findStaleNoArt(kind, { candidates, noArt }, staleNoArt);
    for (const [id, names] of Object.entries(candidates[kind]).toSorted(([left], [right]) =>
      compareStrings(left, right),
    )) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sprites stage sequentially so the staged output order and peak memory stay deterministic
      await stageEntity(kind, id, names);
    }
  }
};

const stageEntitySprites = async (
  { candidates, noArt }: { candidates: EntitySpriteCandidates; noArt: SpriteNoArt },
  pngs: ReadonlyMap<string, Buffer>,
  outputDir: string,
): Promise<Omit<EntitySpriteExtractionResult, "overridden" | "source">> => {
  const missing: string[] = [];
  const staleNoArt: string[] = [];
  const staged: StagedSprite[] = [];
  let extracted = 0;
  let skipped = 0;
  let total = 0;
  const stageEntity = async (
    kind: EntitySpriteKind,
    id: string,
    names: readonly string[],
  ): Promise<void> => {
    const name = names.find((candidate) => pngs.has(candidate));
    if (
      !entityHasArtToStage({ id, kind, name, names }, noArt, { missing, staleNoArt }) ||
      !hasText(name)
    ) {
      return;
    }
    total++;
    const data = pngs.get(name);
    if (!data) {
      return;
    }
    const counts = await stageEntitiesForSprite([id], () => convertToWebp(data), {
      entityOutputDir: join(outputDir, kind),
      staged,
    });
    extracted += counts.extracted;
    skipped += counts.skipped;
  };
  await visitSortedSpriteCandidates({ candidates, noArt }, staleNoArt, stageEntity);
  return { extracted, missing, skipped, staged, staleNoArt, total };
};

interface EntitySpriteSelection {
  candidates: EntitySpriteCandidates;
  noArt: SpriteNoArt;
}

/**
 * Converts the icon of every entity in `candidates` to webp at `outputDir/<kind>/<id>.webp`,
 * taking each entity's first candidate the assets hold, & defers writes to {@link publishSprites}
 * like {@link extractSprites}. An entity without art is `missing` unless `noArt` lists it; a listed
 * entity that has art, or isn't in `candidates`, is `staleNoArt`. Either fails the run.
 */
const extractEntitySprites = async (
  assetsDir: string,
  targets: EntitySpriteSelection,
  { outputDir, zipPath }: SpriteDestination,
): Promise<EntitySpriteExtractionResult> => {
  const { candidates } = targets;
  const wanted = new Set(Object.values(candidates).flatMap((map) => Object.values(map).flat()));
  const resolvedZipPath = zipPath ?? resolveAssetsZipPath(assetsDir);
  const pngs = hasText(resolvedZipPath)
    ? await readZipSprites(ENTITY_SPRITE_KIND, resolvedZipPath, wanted)
    : readFilesystemSprites(ENTITY_SPRITE_KIND, assetsDir, wanted);

  const result = await stageEntitySprites(targets, pngs, outputDir);
  console.log(
    `  Sprites: ${result.total.toString()} entities across ${Object.keys(candidates).length.toString()} kinds, ` +
      `${pngs.size.toString()} source PNGs found`,
  );
  return {
    ...result,
    overridden: 0,
    source: hasText(resolvedZipPath) ? "zip" : "filesystem",
  };
};

/** Writes staged sprite conversions to disk. Call only after every pipeline validation passes. */
const publishSprites = (staged: readonly StagedSprite[]): void => {
  for (const { data, outPath } of staged) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, data);
  }
};

const buildSpriteIndex = (kind: SpriteKind, rootDir: string, index: Map<string, string>): void => {
  const candidates: { path: string; spriteName: string }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((left, right) =>
      compareStrings(left.name, right.name),
    )) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name));
      } else if (entry.name.endsWith(PNG_EXTENSION) && kind.matchesFilename(entry.name)) {
        candidates.push({
          path: join(dir, entry.name),
          spriteName: entry.name.slice(0, -PNG_EXTENSION.length),
        });
      }
    }
  };

  walk(rootDir);
  for (const { path, spriteName } of candidates.toSorted((left, right) =>
    compareStrings(left.path, right.path),
  )) {
    if (!index.has(spriteName)) {
      index.set(spriteName, path);
    }
  }
};

const convertToWebp = async (pngData: Buffer): Promise<Buffer> =>
  sharp(pngData).webp({ effort: 6, lossless: true }).toBuffer();

const addSpriteTarget = (
  [entityId, iconSprite]: [string, string],
  applyOverrides: boolean,
  {
    entityIdsBySprite,
    overriddenEntityIds,
  }: { entityIdsBySprite: Map<string, string[]>; overriddenEntityIds: string[] },
): void => {
  const reason = applyOverrides ? MISSING_SPRITE_OVERRIDES[iconSprite] : undefined;
  if (hasText(reason)) {
    overriddenEntityIds.push(entityId);
  } else {
    const entityIds = entityIdsBySprite.get(iconSprite);
    if (entityIds) {
      entityIds.push(entityId);
    } else {
      entityIdsBySprite.set(iconSprite, [entityId]);
    }
  }
};

const collectSpriteTargets = (
  iconSpritesByEntityId: Record<string, string>,
  applyOverrides: boolean,
) => {
  const entityIdsBySprite = new Map<string, string[]>();
  const overriddenEntityIds: string[] = [];
  for (const [entityId, iconSprite] of Object.entries(iconSpritesByEntityId)) {
    addSpriteTarget([entityId, iconSprite], applyOverrides, {
      entityIdsBySprite,
      overriddenEntityIds,
    });
  }

  if (overriddenEntityIds.length > 0) {
    console.log(
      `  Skipping ${overriddenEntityIds.length.toString()} entities with overridden sprites ` +
        `(no standard icon available)`,
    );
  }
  return { entityIdsBySprite, overriddenEntityIds };
};

interface SpriteInput {
  assetsDir: string;
  iconSpritesByEntityId: Record<string, string>;
}

const extractSpritesForKind = async (
  kind: SpriteKind,
  { assetsDir, iconSpritesByEntityId }: SpriteInput,
  { outputDir, zipPath: zipPathOverride }: SpriteDestination,
): Promise<SpriteExtractionResult> => {
  const { entityIdsBySprite, overriddenEntityIds } = collectSpriteTargets(
    iconSpritesByEntityId,
    kind === ITEM_SPRITE_KIND,
  );

  const kindOutputDir = join(outputDir, kind.outputSubdir);
  const zipPath = zipPathOverride ?? resolveAssetsZipPath(assetsDir);
  const result = hasText(zipPath)
    ? await extractSpritesFromZip(kind, zipPath, {
        entityIdsBySprite,
        entityOutputDir: kindOutputDir,
      })
    : await extractSpritesFromFilesystem(kind, assetsDir, {
        entityIdsBySprite,
        entityOutputDir: kindOutputDir,
      });
  result.overridden = overriddenEntityIds.length;
  return result;
};

const requireFilesystemSpriteIndex = (kind: SpriteKind, assetsDir: string): Map<string, string> => {
  const spriteIndex = new Map<string, string>();
  for (const subdir of kind.searchDirs) {
    const dir = resolve(assetsDir, subdir);
    if (existsSync(dir) && statSync(dir).isDirectory()) {
      buildSpriteIndex(kind, dir, spriteIndex);
    }
  }

  if (spriteIndex.size === 0) {
    throw new Error(
      `No sprite PNGs found in any search directory.\n` +
        `The full assets directory must be extracted (not just fiddle/).`,
    );
  }
  return spriteIndex;
};

const stageGroupedSprites = async (
  entityIdsBySprite: Map<string, string[]>,
  entityOutputDir: string,
  loadSprite: (spriteName: string) => (() => Promise<Buffer>) | undefined,
): Promise<Pick<SpriteExtractionResult, "extracted" | "missing" | "skipped" | "staged">> => {
  let extracted = 0;
  let skipped = 0;
  const missing: string[] = [];
  const staged: StagedSprite[] = [];

  const stageSprite = async (spriteName: string): Promise<void> => {
    const entityIds = entityIdsBySprite.get(spriteName) ?? [];
    const loadWebp = loadSprite(spriteName);
    if (!loadWebp) {
      missing.push(spriteName);
      return;
    }

    const counts = await stageEntitiesForSprite(entityIds, loadWebp, { entityOutputDir, staged });
    extracted += counts.extracted;
    skipped += counts.skipped;
  };
  for (const spriteName of [...entityIdsBySprite.keys()].toSorted(compareStrings)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sprites stage sequentially so the staged output order and peak memory stay deterministic
    await stageSprite(spriteName);
  }

  return { extracted, missing, skipped, staged };
};

interface SpriteStagingTarget {
  entityIdsBySprite: Map<string, string[]>;
  entityOutputDir: string;
}

const extractSpritesFromFilesystem = async (
  kind: SpriteKind,
  assetsDir: string,
  { entityIdsBySprite, entityOutputDir }: SpriteStagingTarget,
): Promise<SpriteExtractionResult> => {
  const spriteIndex = requireFilesystemSpriteIndex(kind, assetsDir);

  const total = totalEntityCount(entityIdsBySprite);
  console.log(
    `  Sprites: ${entityIdsBySprite.size.toString()} unique sprites for ${total.toString()} entities, ` +
      `${spriteIndex.size.toString()} available`,
  );

  const staged = await stageGroupedSprites(entityIdsBySprite, entityOutputDir, (spriteName) => {
    const sourcePath = spriteIndex.get(spriteName);
    return hasText(sourcePath) ? () => convertToWebp(readFileSync(sourcePath)) : undefined;
  });

  return {
    ...staged,
    overridden: 0,
    source: "filesystem",
    total,
  };
};

const extractSpritesFromZip = async (
  kind: SpriteKind,
  zipPath: string,
  { entityIdsBySprite, entityOutputDir }: SpriteStagingTarget,
): Promise<SpriteExtractionResult> => {
  const spriteData = await readZipSprites(kind, zipPath, new Set(entityIdsBySprite.keys()));

  if (spriteData.size === 0) {
    throw new Error(
      `No sprite PNGs found in any search directory.\n` +
        `The full assets directory must be extracted (not just fiddle/).`,
    );
  }

  const total = totalEntityCount(entityIdsBySprite);

  console.log(
    `  Sprites: ${entityIdsBySprite.size.toString()} unique sprites for ${total.toString()} entities, ` +
      `${spriteData.size.toString()} found in zip`,
  );

  const staged = await stageGroupedSprites(entityIdsBySprite, entityOutputDir, (spriteName) => {
    const pngData = spriteData.get(spriteName);
    return pngData ? () => convertToWebp(pngData) : undefined;
  });

  return {
    ...staged,
    overridden: 0,
    source: "zip",
    total,
  };
};

/** Reads each wanted sprite's PNG from the extracted search directories, by sprite name. */
const readFilesystemSprites = (
  kind: SpriteKind,
  assetsDir: string,
  wanted: ReadonlySet<string>,
): Map<string, Buffer> => {
  const index = requireFilesystemSpriteIndex(kind, assetsDir);
  const result = new Map<string, Buffer>();
  for (const name of wanted) {
    const path = index.get(name);
    if (hasText(path)) {
      result.set(name, readFileSync(path));
    }
  }
  return result;
};

const matchZipSprite = (filename: string, kind: SpriteKind, zipPrefixes: string[]) => {
  if (filename.endsWith("/") || !filename.endsWith(PNG_EXTENSION)) {
    return;
  }
  const priority = zipPrefixes.findIndex((prefix) => filename.startsWith(prefix));
  if (priority === -1) {
    return;
  }
  const basename = posix.basename(filename);
  if (!kind.matchesFilename(basename)) {
    return;
  }
  const name = basename.slice(0, -PNG_EXTENSION.length);

  return { name, priority };
};

const readPreferredZipSprite = async (
  entry: Entry,
  { name, priority }: { name: string; priority: number },
  {
    selected,
    result,
  }: { result: Map<string, Buffer>; selected: Map<string, { path: string; priority: number }> },
): Promise<void> => {
  const current = selected.get(name);
  // Match disk lookup: search-directory priority, then sorted relative filename.
  const preferred =
    !current ||
    priority < current.priority ||
    (priority === current.priority && compareStrings(entry.filename, current.path) < 0);
  if (!preferred) {
    return;
  }
  selected.set(name, { path: entry.filename, priority });
  const stream = await entry.openReadStream();
  result.set(name, await buffer(stream));
};

const readWantedZipSprites = async (
  zipFile: Awaited<ReturnType<typeof open>>,
  { kind, zipPrefixes }: { kind: SpriteKind; zipPrefixes: string[] },
  wanted: ReadonlySet<string>,
): Promise<Map<string, Buffer>> => {
  const selected = new Map<string, { path: string; priority: number }>();
  const result = new Map<string, Buffer>();
  try {
    const readSprite = async (entry: Entry): Promise<void> => {
      const match = matchZipSprite(entry.filename, kind, zipPrefixes);
      if (!match || !wanted.has(match.name)) {
        return;
      }
      const { name, priority } = match;
      await readPreferredZipSprite(entry, { name, priority }, { result, selected });
    };
    for await (const entry of zipFile) {
      await readSprite(entry);
    }
  } finally {
    await zipFile.close();
  }
  return result;
};

/** Reads each wanted sprite's PNG from `assets.zip`, by search-directory priority then path. */
const readZipSprites = async (
  kind: SpriteKind,
  zipPath: string,
  wanted: ReadonlySet<string>,
): Promise<Map<string, Buffer>> => {
  const zipPrefixes = zipSearchPrefixes(kind);
  // Each kind opens its own handle: a fully iterated yauzl-promise ZipFile yields no entries again.
  const zipFile = await open(zipPath);
  console.log(`  Reading ${kind.outputSubdir || "entity"} sprites from ${zipPath}`);
  return readWantedZipSprites(zipFile, { kind, zipPrefixes }, wanted);
};

const stageChangedSprite = (outPath: string, webpData: Buffer, staged: StagedSprite[]): boolean => {
  if (existsSync(outPath) && readFileSync(outPath).equals(webpData)) {
    return false;
  }
  staged.push({ data: webpData, outPath });
  return true;
};

interface SpriteStaging {
  entityOutputDir: string;
  staged: StagedSprite[];
}

/** Stages one output file per entity ID sharing `spriteName`, converting the source data once. */
const stageEntitiesForSprite = async (
  entityIds: readonly string[],
  loadWebp: () => Promise<Buffer>,
  { entityOutputDir, staged }: SpriteStaging,
): Promise<{ extracted: number; skipped: number }> => {
  let extracted = 0;
  let total = 0;
  let webpData: Buffer | undefined;

  for (const entityId of [...entityIds].toSorted(compareStrings)) {
    const outPath = join(entityOutputDir, `${entityId}.webp`);
    // Compare the converted bytes so a game update refreshes existing sprites too.
    // oxlint-disable-next-line eslint/no-await-in-loop -- convert each shared sprite once before comparing existing outputs
    webpData ??= await loadWebp();
    extracted += Number(stageChangedSprite(outPath, webpData, staged));
    total++;
  }

  return { extracted, skipped: total - extracted };
};

const totalEntityCount = (entityIdsBySprite: Map<string, string[]>): number => {
  let total = 0;
  for (const entityIds of entityIdsBySprite.values()) {
    total += entityIds.length;
  }
  return total;
};

export { extractEntitySprites, extractSprites, extractVillagerSprites, publishSprites };
export type { EntitySpriteExtractionResult, SpriteExtractionResult, StagedSprite };
