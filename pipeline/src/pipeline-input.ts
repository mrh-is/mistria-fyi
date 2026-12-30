import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { hasText } from "#lib/utils/has-text.js";

import type { CliOptions } from "./cli-options.js";
import { parseCliOptions, resolveCallerPath } from "./cli-options.js";
import { errorMessage } from "./error-message.js";
import { fail } from "./fail.js";
import { assertGameLanguageMapExhaustive } from "./localize/locale-codes.js";
import { resolveVersionedAssetsDir } from "./parse/asset-input.js";
import {
  DEFAULT_WINDOWS_STEAM_ASSETS_DIR,
  defaultMacSteamAssetsDir,
  defaultSteamAssetsDir,
  resolveAssetsZipPath,
} from "./parse/assets-zip.js";
import { parseFiddle, parseFiddleFromZip } from "./parse/parse-fiddle.js";

/** The default Steam install's `assets.zip` folder, when the game is installed there. */
const installedAssetsDir = (): string | undefined => {
  const dir = defaultSteamAssetsDir();
  return dir !== undefined && existsSync(dir) ? dir : undefined;
};

const readPipelineOptions = (args: readonly string[]): CliOptions | undefined => {
  try {
    return parseCliOptions(args);
  } catch (error) {
    fail(`❌ ${errorMessage(error)}`);
    return undefined;
  }
};

const resolvePipelineAssets = (options: CliOptions): string | undefined => {
  const callerAssetsDir = options.assetsDir ?? process.env.MISTRIA_ASSETS;
  const inputDir =
    (callerAssetsDir === undefined ? undefined : resolveCallerPath(callerAssetsDir)) ??
    installedAssetsDir();
  if (!hasText(inputDir)) {
    fail(
      "Usage: pnpm run pipeline -- <assets-dir | game-files-root> [--version=X.Y.Z|current]",
      "  Or set the MISTRIA_ASSETS environment variable",
      "  Or install the game at its default Steam location on Windows or macOS:",
      `    ${DEFAULT_WINDOWS_STEAM_ASSETS_DIR}`,
      `    ${defaultMacSteamAssetsDir()}`,
    );
    return;
  }
  try {
    return resolveVersionedAssetsDir(inputDir, options.version);
  } catch (error) {
    fail(`❌ ${errorMessage(error)}`);
    return undefined;
  }
};

type FiddleSource = { readonly kind: "disk" } | { readonly kind: "zip"; readonly zipPath: string };

const resolveFiddleSource = (assetsDir: string): FiddleSource | undefined => {
  // Prefer an already-extracted fiddle/ on disk; otherwise read straight out of assets.zip
  // (Steam's own distribution format) without ever extracting it. Either shape produces the same
  // ParsedGameData, so every downstream extractor is source-agnostic.
  const fiddleDir = resolve(assetsDir, "fiddle");
  if (existsSync(fiddleDir)) {
    return { kind: "disk" };
  }
  const zipPath = resolveAssetsZipPath(assetsDir);
  if (!hasText(zipPath)) {
    fail(
      `❌ Missing input: no fiddle/ directory and no assets.zip found under ${assetsDir}`,
      "   Pass the path to the assets directory containing fiddle/, or to a directory",
      "   containing assets.zip (e.g. the Steam install directory).",
    );
    return;
  }
  return { kind: "zip", zipPath };
};

const parsePipelineInput = async (
  options: CliOptions,
  assetsDir: string,
  fiddleSource: FiddleSource,
): Promise<ReturnType<typeof parseFiddle> | undefined> => {
  const fullRun = !options.parseOnly && !options.villagerSpritesOnly;
  if (fiddleSource.kind === "zip" && fullRun) {
    fail(
      "❌ Full pipeline extraction requires an on-disk fiddle/ directory.",
      "   Extract your game assets first, or use --parse-only or --villager-sprites-only with assets.zip.",
    );
    return;
  }

  if (fullRun) {
    assertGameLanguageMapExhaustive(assetsDir);
  }

  console.log("Step 1: Parsing TOML data...");
  return fiddleSource.kind === "disk"
    ? parseFiddle(assetsDir)
    : parseFiddleFromZip(fiddleSource.zipPath, options.villagerSpritesOnly ? ["npcs"] : undefined);
};

export { parsePipelineInput, readPipelineOptions, resolveFiddleSource, resolvePipelineAssets };
export type { FiddleSource };
