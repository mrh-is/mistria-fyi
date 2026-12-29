import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import sharp from "sharp";

import { compareStrings } from "../ordering.js";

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

/** Writes staged sprite conversions to disk. Call only after every pipeline validation passes. */
const publishSprites = (staged: readonly StagedSprite[]): void => {
  for (const { data, outPath } of staged) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, data);
  }
};

const convertToWebp = async (pngData: Buffer): Promise<Buffer> =>
  sharp(pngData).webp({ effort: 6, lossless: true }).toBuffer();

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

export { convertToWebp, publishSprites, stageEntitiesForSprite };
export type { SpriteDestination, SpriteExtractionResult, StagedSprite };
