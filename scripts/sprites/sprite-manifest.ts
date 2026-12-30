/**
 * Rebuilds the browser suites' sprite manifest (`tests/browser/fixtures/sprite-dimensions.json`)
 * from the staged sprites `pnpm run sprites:upload` publishes. Each sprite the app can request (every
 * tracker-data item & villager, plus Everything's other kinds) gets its native `<width>x<height>`, or
 * `null` when no sprite is staged for it (production serves a 404). Reads local files only.
 *
 *   pnpm run sprites:manifest [sprites-dir]   (default: pipeline/output/sprites)
 *
 * Stage a complete sprite tree first with `pnpm run pipeline -- <path> --sprites`.
 */
import "#scripts/lib/require-pinned-node";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import sharp from "sharp";

import { everythingSpriteKeys } from "#lib/sprites/everything-sprites.js";
import type { Mutable } from "#lib/utils/mutable.js";

import trackerData from "../../src/lib/data/tracker-data.json" with { type: "json" };

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MANIFEST_PATH = join(REPO_ROOT, "tests/browser/fixtures/sprite-dimensions.json");
const FIXTURE_DIR = join(REPO_ROOT, "tests/browser/fixtures");
const SPRITE_KINDS = ["items", "villagers"] as const;

type SpriteManifest = Readonly<Record<string, null | string>>;

/**
 * Every sprite key the app can request, sorted: `items/<id>` & `villagers/<id>` for each tracker
 * item & villager, plus `extraKeys` (Everything's other kinds & the Renown rewards).
 */
const spriteKeys = (
  data: Readonly<{
    items: Readonly<Record<string, unknown>>;
    villagers: Readonly<Record<string, unknown>>;
  }>,
  extraKeys: readonly string[] = [],
): string[] =>
  [
    ...new Set([
      ...SPRITE_KINDS.flatMap((kind) => Object.keys(data[kind]).map((id) => `${kind}/${id}`)),
      ...extraKeys,
    ]),
  ].toSorted();

/** Whether the directory holds a sprite at any depth: `alpaca/bowtie` nests its file a level down. */
const hasSprites = (dir: string): boolean =>
  existsSync(dir) &&
  readdirSync(dir, { recursive: true }).some((name) => String(name).endsWith(".webp"));

const buildSpriteManifest = async (
  spritesDir: string,
  keys: readonly string[],
): Promise<SpriteManifest> => {
  const kinds = new Set([...SPRITE_KINDS, ...keys.map((key) => key.slice(0, key.indexOf("/")))]);
  // A partial tree (e.g. only `sprites:villagers`) would silently turn every sprite into a 404.
  const missing = [...kinds].find((kind) => !hasSprites(join(spritesDir, kind)));
  if (missing !== undefined) {
    throw new Error(
      `No staged ${missing} sprites in ${join(spritesDir, missing)}; run pnpm run pipeline -- <path> --sprites first.`,
    );
  }
  const manifest: Mutable<SpriteManifest> = {};
  for (const key of keys) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential reads keep peak memory flat across ~2,700 files
    manifest[key] = await spriteSize(join(spritesDir, `${key}.webp`));
  }
  return manifest;
};

/** The sprite's `<width>x<height>`, or null when it has no file. */
const spriteSize = async (path: string): Promise<null | string> => {
  if (!existsSync(path)) {
    // oxlint-disable-next-line unicorn/no-null -- the manifest is JSON, which would drop `undefined`
    return null;
  }
  const { height, width } = await sharp(readFileSync(path)).metadata();
  return `${String(width)}x${String(height)}`;
};

/** Sizes the browser fixture can't serve yet; each needs a synthetic `<size>.webp` committed. */
const missingFixtureSizes = (manifest: SpriteManifest, fixtureDir: string): string[] => {
  const sizes = new Set(Object.values(manifest).filter((size) => size !== null));
  return [...sizes].filter((size) => !existsSync(join(fixtureDir, `${size}.webp`))).toSorted();
};

const main = async (): Promise<void> => {
  const spritesDir = resolve(process.argv[2] ?? join(REPO_ROOT, "pipeline/output/sprites"));
  const manifest = await buildSpriteManifest(
    spritesDir,
    spriteKeys(trackerData, everythingSpriteKeys()),
  );
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, undefined, 2)}\n`);
  const missing = Object.values(manifest).filter((size) => size === null).length;
  console.log(
    `Wrote ${String(Object.keys(manifest).length)} entries (${String(missing)} without a sprite) to ${MANIFEST_PATH}`,
  );

  const newSizes = missingFixtureSizes(manifest, FIXTURE_DIR);
  if (newSizes.length > 0) {
    console.error(
      `Add a synthetic fixture for each new size (see tests/browser/fixtures/README.md): ${newSizes.join(", ")}`,
    );
    process.exitCode = 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

export { buildSpriteManifest, missingFixtureSizes, spriteKeys };
export type { SpriteManifest };
