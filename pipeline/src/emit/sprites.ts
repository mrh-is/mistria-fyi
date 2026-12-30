import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { compareStrings } from "../ordering.js";
import { resolveAssetsZipPath } from "../parse/assets-zip.js";
import { readZipSprites, requireFilesystemSpriteIndex } from "./sprite-files.js";
import { ITEM_SPRITE_KIND, VILLAGER_SPRITE_KIND } from "./sprite-kinds.js";
import type { SpriteKind } from "./sprite-kinds.js";
import type { SpriteDestination, SpriteExtractionResult, StagedSprite } from "./sprite-staging.js";
import { convertToWebp, stageEntitiesForSprite } from "./sprite-staging.js";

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
  iconSpritesByItemId: Readonly<Record<string, string>>,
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
  iconSpritesByVillagerId: Readonly<Record<string, string>>,
  destination: SpriteDestination,
): Promise<SpriteExtractionResult> =>
  extractSpritesForKind(
    VILLAGER_SPRITE_KIND,
    { assetsDir, iconSpritesByEntityId: iconSpritesByVillagerId },
    destination,
  );

const addSpriteTarget = (
  [entityId, iconSprite]: readonly [string, string],
  applyOverrides: boolean,
  {
    entityIdsBySprite,
    overriddenEntityIds,
  }: Readonly<{
    entityIdsBySprite: Mutable<Map<string, string[]>>;
    overriddenEntityIds: Mutable<string[]>;
  }>,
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
  iconSpritesByEntityId: Readonly<Record<string, string>>,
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
  readonly assetsDir: string;
  readonly iconSpritesByEntityId: Readonly<Record<string, string>>;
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
  return { ...result, overridden: overriddenEntityIds.length };
};

const stageGroupedSprites = async (
  entityIdsBySprite: ReadonlyMap<string, readonly string[]>,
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
  readonly entityIdsBySprite: ReadonlyMap<string, readonly string[]>;
  readonly entityOutputDir: string;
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

const totalEntityCount = (entityIdsBySprite: ReadonlyMap<string, readonly string[]>): number => {
  let total = 0;
  for (const entityIds of entityIdsBySprite.values()) {
    total += entityIds.length;
  }
  return total;
};

export { extractSprites, extractVillagerSprites };
