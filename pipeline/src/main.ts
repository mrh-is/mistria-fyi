/**
 * The pipeline parses, evaluates in place, assembles (see {@link assembleTrackerData}), and
 * serializes output. Writes begin only after every transformation succeeds.
 * --parse-only checks parser structure without requiring a particular game version.
 */
import "../../scripts/lib/require-pinned-node.js";
import { assembleTrackerData } from "./assemble.js";
import type { CliOptions } from "./cli-options.js";
import { pipelineHelp } from "./cli-options.js";
import type { StagedFile } from "./emit/publish.js";
import { publishFiles } from "./emit/publish.js";
import type { StagedSprite } from "./emit/sprite-staging.js";
import { publishSprites } from "./emit/sprite-staging.js";
import { extractVillagerSprites } from "./emit/sprites.js";
import { errorMessage } from "./error-message.js";
import { requireCraftingMenus } from "./extract/recipe-menus.js";
import { extractVillagerIconSprites } from "./extract/villagers.js";
import { fail } from "./fail.js";
import { createAssetsLocalizer } from "./localize/localize.js";
import { validateReviewedGameFacts } from "./overrides/validate.js";
import { defaultSteamAssetsDir } from "./parse/assets-zip.js";
import { evaluateExpressions } from "./parse/evaluate.js";
import type { ParsedGameData, parseFiddle } from "./parse/parse-fiddle.js";
import { checkParseSmoke } from "./parse/parse-smoke.js";
import type { FiddleSource } from "./pipeline-input.js";
import {
  parsePipelineInput,
  readPipelineOptions,
  resolveFiddleSource,
  resolvePipelineAssets,
  resolvePipelineVersion,
} from "./pipeline-input.js";
import { APP_DATA_DIR, stageTrackerFiles } from "./pipeline-output.js";
import { SPRITES_OUTPUT_ROOT } from "./pipeline-paths.js";
import {
  logSpriteExtraction,
  reportMissingSprites,
  stagePipelineSprites,
} from "./pipeline-sprites.js";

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

await main();
