import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, posix, relative } from "node:path";

import { parse } from "smol-toml";
import { open } from "yauzl-promise";

import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { toPosixPath } from "../../../scripts/lib/paths.js";
import { expectRecord, recordTableSource } from "../data-shapes.js";
import { compareStrings } from "../ordering.js";

const SOURCE_FILE_BY_ROOT_PATH: unique symbol = Symbol("sourceFileByRootPath");

type ParsedGameData = {
  readonly [SOURCE_FILE_BY_ROOT_PATH]: ReadonlyMap<string, string>;
} & Readonly<Record<string, unknown>>;

interface ParsedGameDataResult {
  readonly data: ParsedGameData;
  readonly fileCount: number;
  readonly sourceFileByRootPath: ReadonlyMap<string, string>;
}

interface TomlEntry {
  readonly keyPath: readonly string[];
  readonly relPath: string;
  readonly sourceKey: string;
  readonly text: string;
}

/**
 * Parses the assets root's fiddle/ directory, mapping relative TOML paths to dotted data roots.
 * Non-TOML and .meta.toml files are skipped, while ancestor and descendant root collisions are
 * rejected. Provenance is embedded non-enumerably, so it survives mutation but not JSON
 * serialization.
 */
const parseFiddle = (assetsDir: string): ParsedGameDataResult => {
  const fiddleDir = join(assetsDir, "fiddle");
  const sourceFileByRootPath = new Map<string, string>();
  const data = attachProvenance({}, sourceFileByRootPath);

  const entries: TomlEntry[] = [];
  walkDirectory(fiddleDir, fiddleDir, (entry) => {
    entries.push(entry);
  });

  for (const entry of entries.toSorted((left, right) =>
    compareStrings(left.relPath, right.relPath),
  )) {
    processTomlEntry(data, sourceFileByRootPath, entry);
  }

  console.log(`  Parsed ${sourceFileByRootPath.size} TOML files from ${fiddleDir}`);
  return { data, fileCount: sourceFileByRootPath.size, sourceFileByRootPath };
};

/** Since 1.0.9, `assets.zip` entries sit at the archive root, such as `fiddle/items/crops.toml`. */
const FIDDLE_ZIP_PREFIX = "fiddle/";

const readZipTomlEntries = async (
  zipPath: string,
  paths: readonly string[] | undefined,
): Promise<TomlEntry[]> => {
  const entries: TomlEntry[] = [];
  const zipFile = await open(zipPath);
  try {
    for await (const entry of zipFile) {
      const tomlEntry = await zipEntryToTomlEntry(entry, paths);
      if (tomlEntry) {
        entries.push(tomlEntry);
      }
    }
  } finally {
    await zipFile.close();
  }

  return entries;
};

/**
 * Parses `fiddle/` directly out of the game's `assets.zip`, without extracting it to disk. Reads
 * only the small TOML entries the pipeline needs; the zip's PNGs and other binary assets are never
 * decompressed. Produces the same {@link ParsedGameDataResult} shape as {@link parseFiddle}, so
 * every downstream extractor works unmodified regardless of source. When `paths` is given, only
 * TOML entries whose dotted root path starts with one of those paths is parsed — useful for
 * lightweight runs that only need a subset of the data (e.g. villager sprite extraction needs
 * only `npcs`).
 */
const parseFiddleFromZip = async (
  zipPath: string,
  paths?: readonly string[],
): Promise<ParsedGameDataResult> => {
  const sourceFileByRootPath = new Map<string, string>();
  const data = attachProvenance({}, sourceFileByRootPath);

  const entries = await readZipTomlEntries(zipPath, paths);

  for (const entry of entries.toSorted((left, right) =>
    compareStrings(left.relPath, right.relPath),
  )) {
    processTomlEntry(data, sourceFileByRootPath, entry);
  }
  console.log(`  Parsed ${sourceFileByRootPath.size} TOML files from ${zipPath}`);
  return { data, fileCount: sourceFileByRootPath.size, sourceFileByRootPath };
};

/**
 * Embeds `sourceFileByRootPath` as non-enumerable provenance, so it survives mutation but not JSON
 * serialization. Test fixtures use it to build fiddles that {@link sourceFileFor} can resolve.
 */
const attachProvenance = (
  data: Readonly<Record<string, unknown>>,
  sourceFileByRootPath: ReadonlyMap<string, string>,
): ParsedGameData => {
  Object.defineProperty(data, SOURCE_FILE_BY_ROOT_PATH, {
    enumerable: false,
    value: sourceFileByRootPath,
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- defineProperty has just added the one property ParsedGameData requires
  return data as ParsedGameData;
};

/**
 * Finds the nearest provenance ancestor because the map indexes file roots while callers pass
 * entity or field paths.
 */
const sourceFileFor = (data: ParsedGameData, dottedPath: string): string => {
  let candidate = dottedPath;
  while (candidate.length > 0) {
    const sourceFile = data[SOURCE_FILE_BY_ROOT_PATH].get(candidate);
    if (hasText(sourceFile)) {
      return sourceFile;
    }
    const separator = candidate.lastIndexOf(".");
    candidate = separator === -1 ? "" : candidate.slice(0, separator);
  }
  throw new Error(`No TOML source file found for ${dottedPath}`);
};

/** Rejects a root path that collides with an existing one, including an ancestor/descendant pair. */
const assertNoCollision = (
  sourceFileByRootPath: ReadonlyMap<string, string>,
  sourceKey: string,
  relPath: string,
): void => {
  const conflictingKey = [...sourceFileByRootPath.keys()].find(
    (existing) =>
      existing === sourceKey ||
      existing.startsWith(`${sourceKey}.`) ||
      sourceKey.startsWith(`${existing}.`),
  );
  if (hasText(conflictingKey)) {
    throw new Error(
      `Duplicate or colliding TOML destinations "${conflictingKey}" and "${sourceKey}" from ${sourceFileByRootPath.get(conflictingKey)} and ${relPath}`,
    );
  }
};

const parseTOMLEntry = (
  text: string,
  relPath: string,
  sourceKey: string,
): Record<string, unknown> => {
  try {
    return parse(text);
  } catch (error) {
    throw new Error(`Failed to parse ${relPath} at ${sourceKey}`, { cause: error });
  }
};

/** Processes a single TOML entry: checks collisions, parses, and registers in the data map. */
const processTomlEntry = (
  data: Stateful<ParsedGameData>,
  sourceFileByRootPath: Mutable<Map<string, string>>,
  entry: TomlEntry,
): void => {
  assertNoCollision(sourceFileByRootPath, entry.sourceKey, entry.relPath);

  const parsed = parseTOMLEntry(entry.text, entry.relPath, entry.sourceKey);
  const { keyPath, relPath, sourceKey } = entry;
  setNestedValue(data, keyPath, { sourceFile: relPath, value: parsed });
  sourceFileByRootPath.set(sourceKey, relPath);
  recordTableSource(parsed, sourceKey, relPath);
};

interface TomlAssignment {
  readonly sourceFile: string;
  readonly value: Readonly<Record<string, unknown>>;
}

const assignTomlRoot = (
  current: Mutable<Record<string, unknown>>,
  path: readonly string[],
  { value, sourceFile }: TomlAssignment,
): void => {
  const lastKey = path.at(-1);
  if (lastKey === undefined) {
    throw new Error(`Empty assignment path from ${sourceFile}`);
  }
  if (lastKey in current) {
    throw new Error(`Duplicate or colliding path ${path.join(".")} from ${sourceFile}`);
  }
  current[lastKey] = value;
};

const setNestedValue = (
  target: Mutable<Record<string, unknown>>,
  path: readonly string[],
  assignment: TomlAssignment,
): void => {
  let current = target;
  for (let index = 0; index < path.length - 1; index++) {
    const key = path[index];
    const next = key in current ? current[key] : {};
    if (!isRecord(next)) {
      throw new Error(
        `Path collision while assigning ${assignment.sourceFile} at ${path.join(".")}`,
      );
    }
    current[key] = next;
    current = next;
  }
  assignTomlRoot(current, path, assignment);
};

/** Fiddle's file stem & ancestor directories become domain-key segments. */
const fiddleKeyPath = (relPath: string): string[] => {
  const { dir, name, root } = posix.parse(relPath);
  const keys = [name];
  let parent = dir;
  while (parent !== root && parent !== ".") {
    keys.unshift(posix.basename(parent));
    parent = posix.dirname(parent);
  }
  return keys;
};

const readTomlFile = (rootDir: string, fullPath: string): TomlEntry => {
  const relPath = toPosixPath(relative(rootDir, fullPath));
  const keyPath = fiddleKeyPath(relPath);
  const sourceKey = keyPath.join(".");
  const text = readFileSync(fullPath, "utf8");

  return { keyPath, relPath, sourceKey, text };
};

const walkDirectory = (dir: string, rootDir: string, onEntry: (entry: TomlEntry) => void): void => {
  const entries = readdirSync(dir).toSorted(compareStrings);

  const visitEntry = (entry: string): void => {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      walkDirectory(fullPath, rootDir, onEntry);
      return;
    }

    if (!entry.endsWith(".toml") || entry.endsWith(".meta.toml")) {
      return;
    }

    onEntry(readTomlFile(rootDir, fullPath));
  };
  for (const entry of entries) {
    visitEntry(entry);
  }
};

const isFiddleToml = (filename: string): boolean =>
  !filename.endsWith("/") &&
  filename.startsWith(FIDDLE_ZIP_PREFIX) &&
  filename.endsWith(".toml") &&
  !filename.endsWith(".meta.toml");

const readZipEntryText = async (
  entry: Readonly<{
    openReadStream: () => Promise<AsyncIterable<Buffer>>;
  }>,
): Promise<string> => {
  const stream = await entry.openReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Converts a zip entry to a TomlEntry by reading its content, or returns undefined if not a valid fiddle TOML file. */
const zipEntryToTomlEntry = async (
  entry: Readonly<{
    filename: string;
    openReadStream: () => Promise<AsyncIterable<Buffer>>;
  }>,
  paths?: readonly string[],
): Promise<TomlEntry | undefined> => {
  if (!isFiddleToml(entry.filename)) {
    return undefined;
  }

  const relPath = entry.filename.slice(FIDDLE_ZIP_PREFIX.length);
  const keyPath = fiddleKeyPath(relPath);
  const sourceKey = keyPath.join(".");
  if (
    paths !== undefined &&
    !paths.some((wantedPath) => sourceKey === wantedPath || sourceKey.startsWith(`${wantedPath}.`))
  ) {
    return undefined;
  }

  const text = await readZipEntryText(entry);

  return { keyPath, relPath, sourceKey, text };
};

/** The parser registers cutscenes.toml as one flat cutscene table. */
const getCutsceneRecords = (
  data: ParsedGameData,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> => {
  if (data.cutscenes === undefined) {
    return {};
  }
  const context = { fieldPath: "cutscenes", sourcePath: sourceFileFor(data, "cutscenes") };
  const raw = expectRecord(data.cutscenes, context);
  if (Object.hasOwn(raw, "cutscenes")) {
    throw new Error(`Expected flat cutscene table in ${context.sourcePath}`);
  }
  return Object.fromEntries(
    Object.entries(raw).map(([id, entry]) => [
      id,
      expectRecord(entry, { ...context, fieldPath: `cutscenes.${id}` }),
    ]),
  );
};

export {
  attachProvenance,
  fiddleKeyPath,
  getCutsceneRecords,
  parseFiddle,
  parseFiddleFromZip,
  sourceFileFor,
};
export type { ParsedGameData, ParsedGameDataResult };
