import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { buffer } from "node:stream/consumers";

import type { Entry } from "yauzl-promise";
import { open } from "yauzl-promise";

import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

import { compareStrings } from "../ordering.js";
import type { SpriteKind } from "./sprite-kinds.js";
import { PNG_EXTENSION, zipSearchPrefixes } from "./sprite-kinds.js";

const buildSpriteIndex = (
  kind: SpriteKind,
  rootDir: string,
  index: Mutable<Map<string, string>>,
): void => {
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

const matchZipSprite = (filename: string, kind: SpriteKind, zipPrefixes: readonly string[]) => {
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
  entry: Stateful<Entry>,
  { name, priority }: Readonly<{ name: string; priority: number }>,
  {
    selected,
    result,
  }: Readonly<{
    result: Mutable<Map<string, Buffer>>;
    selected: Mutable<Map<string, Readonly<{ path: string; priority: number }>>>;
  }>,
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
  zipFile: Stateful<Awaited<ReturnType<typeof open>>>,
  { kind, zipPrefixes }: Readonly<{ kind: SpriteKind; zipPrefixes: readonly string[] }>,
  wanted: ReadonlySet<string>,
): Promise<Map<string, Buffer>> => {
  const selected = new Map<string, { path: string; priority: number }>();
  const result = new Map<string, Buffer>();
  try {
    const readSprite = async (entry: Stateful<Entry>): Promise<void> => {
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

export { readFilesystemSprites, readZipSprites, requireFilesystemSpriteIndex };
