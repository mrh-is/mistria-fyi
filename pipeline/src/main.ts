/**
 * The pipeline parses, evaluates in place, assembles (see {@link assembleTrackerData}), and
 * serializes output. Writes begin only after every transformation succeeds.
 * --parse-only checks parser structure without requiring a particular game version.
 */
import "../../scripts/lib/require-pinned-node.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { NO_ART_ENTITIES } from "#lib/sprites/no-art.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import { hasText } from "#lib/utils/has-text.js";
import { BYTES_PER_KB } from "#lib/utils/units.js";

import { assembleTrackerData } from "./assemble.js";
import type { LocaleChunk } from "./assemble.js";
import { parseCliOptions, pipelineHelp, resolveCallerPath } from "./cli-options.js";
import type { CliOptions } from "./cli-options.js";
import { optionalString, tableAt } from "./data-shapes.js";
import { publishFiles } from "./emit/publish.js";
import type { StagedFile } from "./emit/publish.js";
import {
  extractEntitySprites,
  extractSprites,
  extractVillagerSprites,
  publishSprites,
} from "./emit/sprites.js";
import type { SpriteExtractionResult, StagedSprite } from "./emit/sprites.js";
import { errorMessage } from "./error-message.js";
import { requireCraftingMenus } from "./extract/recipe-menus.js";
import { extractVillagerIconSprites } from "./extract/villagers.js";
import { assertGameLanguageMapExhaustive } from "./localize/locale-codes.js";
import { createAssetsLocalizer, generateLocaleManifest } from "./localize/localize.js";
import { validateReviewedGameFacts } from "./overrides/validate.js";
import { readCommittedGameVersion, resolveVersionedAssetsDir } from "./parse/asset-input.js";
import {
  DEFAULT_WINDOWS_STEAM_ASSETS_DIR,
  defaultMacSteamAssetsDir,
  defaultSteamAssetsDir,
  readInstalledGameVersion,
  resolveAssetsZipPath,
  resolveSpriteArchivePath,
} from "./parse/assets-zip.js";
import { evaluateExpressions } from "./parse/evaluate.js";
import { parseFiddle, parseFiddleFromZip } from "./parse/parse-fiddle.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";
import { checkParseSmoke } from "./parse/parse-smoke.js";

const PIPELINE_ROOT = resolve(import.meta.dirname, "..");
const APP_DATA_DIR = resolve(PIPELINE_ROOT, "..", "src", "lib", "data");
const OUTPUT_FILE = "tracker-data.json";
const SPRITES_OUTPUT_ROOT = resolve(PIPELINE_ROOT, "output", "sprites");

/** Prints each line as an error and flags the run as failed; callers return right after. */
const fail = (...lines: string[]): void => {
  for (const line of lines) {
    console.error(line);
  }
  process.exitCode = 1;
};

/** Logs sprite extraction results for a given entity kind. */
const logSpriteExtraction = (label: string, result: SpriteExtractionResult): void => {
  console.log(
    `  ${label}: extracted ${result.extracted} new, ${result.skipped} unchanged, ${result.total} total`,
  );
};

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

type FiddleSource = { kind: "disk" } | { kind: "zip"; zipPath: string };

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

const runParseOnly = (parsed: ReturnType<typeof parseFiddle>, options: CliOptions): void => {
  try {
    checkParseSmoke(parsed, options.parseProfile);
  } catch (error) {
    fail(`  ❌ ${errorMessage(error)}`);
    return;
  }
  console.log(
    `  ✅ Parse-only ${options.parseProfile ? `${options.parseProfile} fixture profile` : "structural smoke test"} passed`,
  );
};

const runPipeline = async (
  options: CliOptions,
  assetsDir: string,
  fiddleSource: FiddleSource,
): Promise<void> => {
  const parsed = await parsePipelineInput(options, assetsDir, fiddleSource);
  if (!parsed) {
    return;
  }
  if (options.parseOnly) {
    runParseOnly(parsed, options);
    return;
  }
  if (options.villagerSpritesOnly) {
    await runVillagerSpritesOnly(parsed.data, assetsDir);
    return;
  }
  await runFullPipeline(options, assetsDir, parsed.data);
};

const runWithAssetSource = async (options: CliOptions): Promise<void> => {
  const assetsDir = resolvePipelineAssets(options);
  if (assetsDir === undefined) {
    return;
  }
  const fiddleSource = resolveFiddleSource(assetsDir);
  if (fiddleSource) {
    await runPipeline(options, assetsDir, fiddleSource);
  }
};

const main = async (): Promise<void> => {
  const options = readPipelineOptions(process.argv.slice(2));
  if (!options) {
    return;
  }
  if (options.help) {
    console.log(
      pipelineHelp({
        dataDir: APP_DATA_DIR,
        installDir: defaultSteamAssetsDir(),
        spritesDir: SPRITES_OUTPUT_ROOT,
      }),
    );
    return;
  }
  console.log("📚 Mistria Field Guide data pipeline\n");

  await runWithAssetSource(options);
};

const resolvePipelineVersion = (
  options: CliOptions,
  assetsDir: string,
  fiddle: ParsedGameData,
): string | undefined => {
  const misc = tableAt(fiddle, "misc");
  const version =
    options.version ??
    optionalString(misc, "version") ??
    readInstalledGameVersion(resolveAssetsZipPath(assetsDir));
  if (!hasText(version)) {
    const committedVersion = readCommittedGameVersion();
    fail(
      "❌ No game version found. Pass --version=X.Y.Z (or --version=current) or ensure misc.version exists.",
      ...(hasText(committedVersion)
        ? [`  The committed ${OUTPUT_FILE} was generated from ${committedVersion}.`]
        : []),
    );
    return;
  }
  return version;
};

const stageLocaleManifest = (assetsDir: string, staged: StagedFile[]): void => {
  const localeManifest = generateLocaleManifest(assetsDir);
  const localeManifestJson = `${JSON.stringify(localeManifest, undefined, 2)}\n`;
  staged.push({ content: localeManifestJson, path: resolve(APP_DATA_DIR, "locales.json") });
  console.log(`  Staged: src/lib/data/locales.json (${localeManifest.length} locales)`);
};

const stageTrackerFiles = (
  assetsDir: string,
  {
    localeChunks,
    trackerData,
  }: Pick<ReturnType<typeof assembleTrackerData>, "localeChunks" | "trackerData">,
): StagedFile[] => {
  // Pretty-printed so a regeneration's Git diff is reviewable; Vite re-emits imported JSON, so the
  // whitespace never reaches the bundle.
  const json = `${JSON.stringify(trackerData, undefined, 2)}\n`;

  console.log("Step 5: Staging outputs...");
  const staged: StagedFile[] = [{ content: json, path: resolve(APP_DATA_DIR, OUTPUT_FILE) }];
  console.log(
    `  Staged: src/lib/data/${OUTPUT_FILE} (${(json.length / BYTES_PER_KB).toFixed(1)} KB)`,
  );

  stageLocaleManifest(assetsDir, staged);

  for (const chunk of localeChunks) {
    stageLocaleChunks(staged, chunk);
  }
  return staged;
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
  { assetsDir, version }: { assetsDir: string; version: string },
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

const prepareTrackerData = (fiddle: ParsedGameData, assetsDir: string, version: string) => {
  console.log(`  Game version: ${version}\n`);
  requireCraftingMenus(fiddle);

  console.log("Step 2: Evaluating expressions...");
  evaluateExpressions(fiddle);
  validateReviewedGameFacts(fiddle);
  console.log();
  return assembleTrackerData(fiddle, createAssetsLocalizer(assetsDir, version), { version });
};

const publishPipelineOutputs = (
  staged: StagedFile[],
  stagedSprites: StagedSprite[],
  sprites: boolean,
): void => {
  console.log(`\nStep ${sprites ? "7" : "6"}: Publishing outputs...`);
  publishFiles(staged);
  publishSprites(stagedSprites);
  console.log(
    `  Published ${staged.length} files${
      stagedSprites.length > 0 ? ` and ${stagedSprites.length} sprites` : ""
    }`,
  );

  console.log("\n✅ Pipeline complete!");
};

const runFullPipeline = async (
  options: CliOptions,
  assetsDir: string,
  fiddle: ParsedGameData,
): Promise<void> => {
  const version = resolvePipelineVersion(options, assetsDir, fiddle);
  if (version === undefined) {
    return;
  }

  const { localeChunks, trackerData, ...spriteInputs } = prepareTrackerData(
    fiddle,
    assetsDir,
    version,
  );
  const staged = stageTrackerFiles(assetsDir, { localeChunks, trackerData });
  const stagedSprites = options.sprites
    ? await stagePipelineSprites({ assetsDir, version }, spriteInputs)
    : [];
  if (!stagedSprites) {
    return;
  }

  publishPipelineOutputs(staged, stagedSprites, options.sprites);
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

/**
 * A lightweight pipeline mode for regenerating only villager sprites: `fiddle.npcs` plus
 * `assets.zip`'s NPC icon PNGs are enough, so this never touches `tracker-data.json`, locale
 * chunks, or any other output, and never requires an on-disk `fiddle/` extraction. It works
 * directly off `assets.zip` (see {@link parseFiddleFromZip}), including at the default Steam
 * install location with zero configuration. Invoke with
 * `pnpm run pipeline -- --villager-sprites-only` or `pnpm run sprites:villagers`.
 */
const runVillagerSpritesOnly = async (fiddle: ParsedGameData, assetsDir: string): Promise<void> => {
  console.log("Step 2: Extracting villager sprites...");
  const iconSpritesByVillagerId = extractVillagerIconSprites(fiddle);
  const result = await extractVillagerSprites(assetsDir, iconSpritesByVillagerId, {
    outputDir: SPRITES_OUTPUT_ROOT,
  });
  logSpriteExtraction("Villagers", result);
  if (reportMissingSprites(result.missing)) {
    return;
  }

  publishSprites(result.staged);
  console.log(`  Published ${result.staged.length} villager sprites`);
  console.log("\n✅ Villager sprites regenerated. Run `pnpm run sprites:upload` to publish them.");
};

/**
 * Stages one `src/lib/data/locales/<bcp47-tag>/<category>.json` chunk per locale. Chunks are
 * emitted for every locale including `en`, which is both a locale in its own right and the
 * fallback every other locale resolves through. Nothing is written until {@link publishFiles}.
 */
const stageLocaleChunks = (staged: StagedFile[], { byLocale, category }: LocaleChunk) => {
  let totalBytes = 0;
  for (const locale of LOCALE_CODES) {
    const directory = resolve(APP_DATA_DIR, "locales", locale);
    const chunkPath = resolve(directory, `${category}.json`);
    const chunkJson = `${JSON.stringify(byLocale[locale], undefined, 2)}\n`;
    staged.push({ content: chunkJson, path: chunkPath });
    totalBytes += chunkJson.length;
  }
  console.log(
    `  Staged: src/lib/data/locales/*/${category}.json ` +
      `(${LOCALE_CODES.length.toString()} locales, ${(totalBytes / BYTES_PER_KB).toFixed(1)} KB total)`,
  );
};

await main();
