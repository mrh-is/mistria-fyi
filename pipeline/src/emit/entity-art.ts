import { join } from "node:path";

import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import type { EntitySpriteCandidates, EntitySpriteKind } from "../extract/entity-sprites.js";
import { compareStrings } from "../ordering.js";
import { resolveAssetsZipPath } from "../parse/assets-zip.js";
import { readFilesystemSprites, readZipSprites } from "./sprite-files.js";
import { ENTITY_SPRITE_KIND } from "./sprite-kinds.js";
import type { SpriteDestination, SpriteExtractionResult, StagedSprite } from "./sprite-staging.js";
import { convertToWebp, stageEntitiesForSprite } from "./sprite-staging.js";

interface EntitySpriteExtractionResult extends SpriteExtractionResult {
  /** No-art entries naming an entity that has art, or one the tracker data doesn't have. */
  readonly staleNoArt: Mutable<string[]>;
}

const entityHasArtToStage = (
  {
    kind,
    id,
    names,
    name,
  }: Readonly<{
    id: string;
    kind: EntitySpriteKind;
    name: string | undefined;
    names: readonly string[];
  }>,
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
  { noArt, candidates }: Readonly<{ candidates: EntitySpriteCandidates; noArt: SpriteNoArt }>,
  staleNoArt: Mutable<string[]>,
): void => {
  const listed = noArt[kind] ?? {};
  for (const id of Object.keys(listed).toSorted(compareStrings)) {
    if (!Object.hasOwn(candidates[kind], id)) {
      staleNoArt.push(`${kind}/${id} (no such entity)`);
    }
  }
};

const visitSortedSpriteCandidates = async (
  { candidates, noArt }: Readonly<{ candidates: EntitySpriteCandidates; noArt: SpriteNoArt }>,
  staleNoArt: Mutable<string[]>,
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
  { candidates, noArt }: Readonly<{ candidates: EntitySpriteCandidates; noArt: SpriteNoArt }>,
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
  readonly candidates: EntitySpriteCandidates;
  readonly noArt: SpriteNoArt;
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

export { extractEntitySprites };
export type { EntitySpriteExtractionResult };
