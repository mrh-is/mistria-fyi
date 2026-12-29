import { NO_ART_ENTITIES } from "#lib/sprites/no-art.js";

import type { assembleTrackerData } from "./assemble.js";
import { extractEntitySprites } from "./emit/entity-art.js";
import type { SpriteExtractionResult, StagedSprite } from "./emit/sprite-staging.js";
import { extractSprites, extractVillagerSprites } from "./emit/sprites.js";
import { fail } from "./fail.js";
import { resolveSpriteArchivePath } from "./parse/assets-zip.js";
import { SPRITES_OUTPUT_ROOT } from "./pipeline-paths.js";

/** Logs sprite extraction results for a given entity kind. */
const logSpriteExtraction = (label: string, result: SpriteExtractionResult): void => {
  console.log(
    `  ${label}: extracted ${result.extracted} new, ${result.skipped} unchanged, ${result.total} total`,
  );
};

const reportStaleNoArt = (staleNoArt: readonly string[]): void => {
  fail(
    `  ❌ ${staleNoArt.length} stale entries in src/lib/sprites/no-art.ts:`,
    ...staleNoArt.map((entry) => `    - ${entry}`),
    "  Aborting before publish: no tracked output file was written.",
  );
};

const checkPipelineSprites = (
  itemSpriteResult: SpriteExtractionResult,
  villagerSpriteResult: SpriteExtractionResult,
  entitySpriteResult: Awaited<ReturnType<typeof extractEntitySprites>>,
): boolean => {
  logSpriteExtraction("Items", itemSpriteResult);
  logSpriteExtraction("Villagers", villagerSpriteResult);
  logSpriteExtraction("Everything's other kinds", entitySpriteResult);
  const missing = [
    ...itemSpriteResult.missing,
    ...villagerSpriteResult.missing,
    ...entitySpriteResult.missing,
  ];
  if (reportMissingSprites(missing)) {
    return false;
  }
  if (entitySpriteResult.staleNoArt.length > 0) {
    reportStaleNoArt(entitySpriteResult.staleNoArt);
    return false;
  }
  return true;
};

const stagePipelineSprites = async (
  { assetsDir, version }: Readonly<{ assetsDir: string; version: string }>,
  {
    entitySpriteCandidates,
    iconSpritesByItemId,
    iconSpritesByVillagerId,
  }: Omit<ReturnType<typeof assembleTrackerData>, "localeChunks" | "trackerData">,
): Promise<StagedSprite[] | undefined> => {
  console.log("\nStep 6: Extracting item, villager, & Everything sprites...");
  const zipPath = resolveSpriteArchivePath(assetsDir, version);
  const itemSpriteResult = await extractSprites(assetsDir, iconSpritesByItemId, {
    outputDir: SPRITES_OUTPUT_ROOT,
    zipPath,
  });
  const villagerSpriteResult = await extractVillagerSprites(assetsDir, iconSpritesByVillagerId, {
    outputDir: SPRITES_OUTPUT_ROOT,
    zipPath,
  });
  const entitySpriteResult = await extractEntitySprites(
    assetsDir,
    { candidates: entitySpriteCandidates, noArt: NO_ART_ENTITIES },
    { outputDir: SPRITES_OUTPUT_ROOT, zipPath },
  );
  if (!checkPipelineSprites(itemSpriteResult, villagerSpriteResult, entitySpriteResult)) {
    return;
  }
  return [...itemSpriteResult.staged, ...villagerSpriteResult.staged, ...entitySpriteResult.staged];
};

/**
 * Reports missing sprites and flags the process as failed. Returns true when the caller must abort
 * the pipeline.
 */
const reportMissingSprites = (missing: readonly string[]): boolean => {
  if (missing.length === 0) {
    return false;
  }
  fail(
    `  ❌ ${missing.length} sprites not found:`,
    ...missing.map((name) => `    - ${name}`),
    "  Aborting before publish: no tracked output file was written.",
  );
  return true;
};

export { logSpriteExtraction, reportMissingSprites, stagePipelineSprites };
