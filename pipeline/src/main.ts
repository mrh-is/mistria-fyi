/**
 * The pipeline parses, evaluates in place, assembles (see {@link assembleTrackerData}), and
 * serializes output. Writes begin only after every transformation succeeds.
 * --parse-only checks parser structure without requiring a particular game version.
 */

import "../../scripts/lib/require-pinned-node.js";
import type { CliOptions } from "./cli-options.js";
import { pipelineHelp } from "./cli-options.js";
import { defaultSteamAssetsDir } from "./parse/assets-zip.js";
import type { FiddleSource } from "./pipeline-input.js";
import {
  parsePipelineInput,
  readPipelineOptions,
  resolveFiddleSource,
  resolvePipelineAssets,
} from "./pipeline-input.js";
import { APP_DATA_DIR } from "./pipeline-output.js";
import { SPRITES_OUTPUT_ROOT } from "./pipeline-paths.js";
import { runFullPipeline } from "./runs/full-run.js";
import { runParseOnly } from "./runs/parse-only.js";
import { runVillagerSpritesOnly } from "./runs/villager-sprites.js";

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

await main();
