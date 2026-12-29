/**
 * Shares an installed Fields of Mistria release with the pipeline & other machines. It extracts the
 * structured asset subtrees from the Steam install's `assets.zip` into
 * `<drive>/v<game version>/assets/`, and files each local autosave under
 * `<drive>/v<version that wrote it>/save/`. Run it after every game update, on the Windows gaming PC
 * or a Mac with the game:
 *
 *   pnpm run game-assets:share [-- --dry-run] [--force] [--drive=<dir>] [--archive=<assets.zip>]
 *                                 [--saves=<dir>] [--version=X.Y.Z] [--help]
 *
 * See docs/game-version-update-protocol.md#share-the-extracted-assets. Files shared from Windows
 * still need copying to each Mac (#local-game-files).
 */
import "../../scripts/lib/require-pinned-node.js";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { inflateSync } from "node:zlib";

import { hasText } from "#lib/utils/has-text.js";

import { expectNumber, expectRecord } from "./data-shapes.js";
import { INPUT_ROOT, extractArchiveSubtrees } from "./parse/asset-input.js";
import { defaultSteamAssetsDir, readInstalledGameVersion } from "./parse/assets-zip.js";

const U64_BYTES = 8;

/** The gaming PC's Google Drive for desktop folder. Development Macs copy each release from it. */
const DEFAULT_WINDOWS_DRIVE_DIR = String.raw`G:\My Drive\Mistria`;

interface ShareDefaults {
  archivePath: string | undefined;
  driveDir: string;
  savesDir: string | undefined;
}

/**
 * Where the installed game, its saves, & the folder to share into live by default. A Mac shares into
 * `pipeline/input`, which links to its local game files.
 */
const defaultShareLocations = (
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): ShareDefaults => {
  const assetsDir = defaultSteamAssetsDir(platform, home);
  const archivePath = hasText(assetsDir)
    ? (platform === "win32" ? win32 : posix).join(assetsDir, "assets.zip")
    : undefined;
  if (platform === "darwin") {
    return {
      archivePath,
      driveDir: INPUT_ROOT,
      savesDir: posix.join(home, "Library/Application Support/FieldsOfMistria/saves"),
    };
  }
  return {
    archivePath,
    driveDir: DEFAULT_WINDOWS_DRIVE_DIR,
    savesDir: hasText(env.LOCALAPPDATA)
      ? win32.join(env.LOCALAPPDATA, "FieldsOfMistria", "saves")
      : undefined,
  };
};

/**
 * The archive subtrees worth sharing: the pipeline reads `fiddle/` & `localization/`; the rest are
 * small and useful for research. Animations, audio, and other bulk trees stay in the archive.
 */
const SHARED_ARCHIVE_PREFIXES = [
  "data_files/",
  "etc/",
  "fiddle/",
  "gml/",
  "localization/",
  "tiled/",
] as const;

interface ShareOptions {
  archivePath: string;
  driveDir: string;
  dryRun: boolean;
  force: boolean;
  log: (message: string) => void;
  savesDir: string | undefined;
  version: string;
}

const readSaveInfoVersion = (text: string, sourcePath: string): string | undefined => {
  const info = expectRecord(JSON.parse(text), {
    fieldPath: "info",
    sourcePath,
  });
  if (info.version === undefined || info.version === null) {
    return undefined;
  }
  const version = expectRecord(info.version, { fieldPath: "info.version", sourcePath });
  return ["major", "minor", "patch"]
    .map((part) => expectNumber(version[part], { fieldPath: `info.version.${part}`, sourcePath }))
    .join(".");
};

const createSaveEntryReader = (data: Buffer) => {
  let offset = 0;
  const readLength = () => {
    const value = Number(data.readBigUInt64LE(offset));
    offset += U64_BYTES;
    return value;
  };
  const readEntryHeader = () => {
    const nameLength = readLength();
    const name = data.toString("utf8", offset, offset + nameLength);
    offset += nameLength;
    const length = readLength();
    return { length, name };
  };
  return {
    readEntryHeader,
    readLength,
    readText: (length: number) => data.toString("utf8", offset, offset + length),
    skip: (length: number) => {
      offset += length;
    },
  };
};

/**
 * The game version that last wrote a `.sav` file, from its `info` entry, or `undefined` when the save
 * has none. `sourcePath` names the file in an error.
 */
const readSaveGameVersion = (sav: Uint8Array, sourcePath: string): string | undefined => {
  const data = Buffer.from(inflateSync(sav));
  const { readEntryHeader, readLength, readText, skip } = createSaveEntryReader(data);

  const entryCount = readLength();
  for (let index = 0; index < entryCount; index++) {
    const { length, name } = readEntryHeader();
    if (name === "info") {
      return readSaveInfoVersion(readText(length), sourcePath);
    }
    skip(length);
  }
  return undefined;
};

const shareGameAssets = async (options: ShareOptions): Promise<void> => {
  const { driveDir, log } = options;
  if (!existsSync(driveDir)) {
    throw new Error(
      `Shared folder not found: ${driveDir}. Pass --drive=<dir>, set MISTRIA_DRIVE_DIR, or on a Mac link pipeline/input to your local game files.`,
    );
  }
  await shareAssets(options);
  shareSaves(options);
  log(options.dryRun ? "Dry run: nothing was written." : "Done.");
};

const shareAssets = ({ archivePath, driveDir, dryRun, force, log, version }: ShareOptions) => {
  const destination = join(driveDir, `v${version}`, "assets");
  if (existsSync(destination) && readdirSync(destination).length > 0 && !force) {
    log(`Assets: ${destination} already exists; skipping (pass --force to replace it).`);
    return Promise.resolve();
  }
  log(`Assets: ${archivePath} → ${destination}`);
  if (dryRun) {
    return Promise.resolve();
  }
  return replaceWithExtraction(archivePath, destination, log);
};

/** Extracts beside the destination first, so a failure never leaves a half-written version. */
const replaceWithExtraction = async (
  archivePath: string,
  destination: string,
  log: (message: string) => void,
) => {
  const staging = `${destination}.partial`;
  rmSync(staging, { force: true, recursive: true });
  const count = await extractArchiveSubtrees(archivePath, staging, SHARED_ARCHIVE_PREFIXES);
  if (count === 0) {
    rmSync(staging, { force: true, recursive: true });
    throw new Error(`No ${SHARED_ARCHIVE_PREFIXES.join(", ")} files in ${archivePath}`);
  }
  rmSync(destination, { force: true, recursive: true });
  // Since 1.0.9, the archive's entries sit at its root, so the staged tree is the assets root.
  renameSync(staging, destination);
  log(`  Extracted ${String(count)} files`);
};

const copySaveIfNeeded = (
  source: string,
  destination: string,
  { action, dryRun }: { action: ReturnType<typeof saveAction>; dryRun: boolean },
): void => {
  if (action === "copy" && !dryRun) {
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
};

const shareSave = (
  name: string,
  savesDir: string,
  { driveDir, dryRun, log }: Pick<ShareOptions, "driveDir" | "dryRun" | "log">,
): void => {
  const source = join(savesDir, name);
  const contents = readFileSync(source);
  const saveVersion = readSaveGameVersion(contents, name);
  if (!hasText(saveVersion)) {
    log(`Saves: ${name} has no game version; skipping.`);
    return;
  }
  const destination = join(driveDir, `v${saveVersion}`, "save", name);
  const action = saveAction(source, contents, destination);
  log(`Saves: ${name} (game ${saveVersion}) → ${destination}: ${action}`);
  copySaveIfNeeded(source, destination, { action, dryRun });
};

const shareSaves = ({ driveDir, dryRun, log, savesDir }: ShareOptions) => {
  if (!hasText(savesDir) || !existsSync(savesDir)) {
    log(`Saves: no save folder at ${savesDir ?? "(unset)"}; skipping.`);
    return;
  }
  const autosaves = readdirSync(savesDir).filter((name) => name.endsWith("-autosave.sav"));
  if (autosaves.length === 0) {
    log(`Saves: no autosaves in ${savesDir}.`);
  }
  for (const name of autosaves) {
    shareSave(name, savesDir, { driveDir, dryRun, log });
  }
};

/** Keeps the newer of two different saves from one game version: later play holds more progress. */
const saveAction = (source: string, contents: Buffer, destination: string) => {
  if (!existsSync(destination)) {
    return "copy";
  }
  if (readFileSync(destination).equals(contents)) {
    return "unchanged";
  }
  return statSync(source).mtimeMs > statSync(destination).mtimeMs ? "copy" : "kept newer copy";
};

/** The command's flags & this machine's default paths, for `--help`. */
const shareHelp = ({ archivePath, driveDir, savesDir }: ShareDefaults): string => {
  // Without a default install, the default Drive folder is only the Windows one.
  const drive =
    archivePath === undefined && driveDir === DEFAULT_WINDOWS_DRIVE_DIR ? undefined : driveDir;
  return `Usage: pnpm run game-assets:share -- [options]

Options:
  --dry-run                Show the plan without writing anything
  --force                  Replace assets that are already shared for this version
  --archive=<assets.zip>   The installed game’s archive
  --saves=<dir>            The game’s save folder
  --drive=<dir>            The shared folder to write to (MISTRIA_DRIVE_DIR also sets it)
  --version=X.Y.Z          The installed game’s version, read from the install by default
  --help                   Show this help

Default paths on this machine:
  Archive  ${archivePath ?? "none on this platform"}
  Saves    ${savesDir ?? "none on this platform"}
  Drive    ${drive ?? "none on this platform"}`;
};

const requireShareArchive = (
  archivePath: string | undefined,
  requestedVersion: string | undefined,
) => {
  if (!hasText(archivePath) || !existsSync(archivePath)) {
    throw new Error(
      `assets.zip not found at ${archivePath ?? "(no default)"}. Pass --archive=<path>.`,
    );
  }
  const version = requestedVersion ?? readInstalledGameVersion(archivePath);
  if (!hasText(version)) {
    throw new Error("Couldn't read the installed game's version. Pass --version=X.Y.Z.");
  }
  return { archivePath, version };
};

const main = async () => {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      archive: { type: "string" },
      drive: { type: "string" },
      "dry-run": { type: "boolean" },
      force: { type: "boolean" },
      help: { type: "boolean" },
      saves: { type: "string" },
      version: { type: "string" },
    },
    strict: true,
  });
  const locations = defaultShareLocations();
  const defaults = {
    ...locations,
    driveDir: process.env.MISTRIA_DRIVE_DIR ?? locations.driveDir,
  };
  if (values.help === true) {
    console.log(shareHelp(defaults));
    return;
  }
  const { archivePath, version } = requireShareArchive(
    values.archive ?? defaults.archivePath,
    values.version,
  );
  await shareGameAssets({
    archivePath,
    driveDir: values.drive ?? defaults.driveDir,
    dryRun: values["dry-run"] ?? false,
    force: values.force ?? false,
    log: (message) => {
      console.log(message);
    },
    savesDir: values.saves ?? defaults.savesDir,
    version,
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

export {
  DEFAULT_WINDOWS_DRIVE_DIR,
  defaultShareLocations,
  readSaveGameVersion,
  SHARED_ARCHIVE_PREFIXES,
  shareGameAssets,
};
export type { ShareDefaults, ShareOptions };
