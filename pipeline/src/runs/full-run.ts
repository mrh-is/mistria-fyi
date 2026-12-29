import type { Stateful } from "#lib/utils/mutable.js";

import { assembleTrackerData } from "../assemble.js";
import type { CliOptions } from "../cli-options.js";
import type { StagedFile } from "../emit/publish.js";
import { publishFiles } from "../emit/publish.js";
import type { StagedSprite } from "../emit/sprite-staging.js";
import { publishSprites } from "../emit/sprite-staging.js";
import { requireCraftingMenus } from "../extract/recipe-menus.js";
import { createAssetsLocalizer } from "../localize/localize.js";
import { validateReviewedGameFacts } from "../overrides/validate.js";
import { evaluateExpressions } from "../parse/evaluate.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { stageTrackerFiles } from "../pipeline-output.js";
import { stagePipelineSprites } from "../pipeline-sprites.js";
import { resolvePipelineVersion } from "../pipeline-version.js";

const prepareTrackerData = (
  fiddle: Stateful<ParsedGameData>,
  assetsDir: string,
  version: string,
) => {
  console.log(`  Game version: ${version}\n`);
  requireCraftingMenus(fiddle);

  console.log("Step 2: Evaluating expressions...");
  evaluateExpressions(fiddle);
  validateReviewedGameFacts(fiddle);
  console.log();
  return assembleTrackerData(fiddle, createAssetsLocalizer(assetsDir, version), { version });
};

const publishPipelineOutputs = (
  staged: readonly StagedFile[],
  stagedSprites: readonly StagedSprite[],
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
  fiddle: Stateful<ParsedGameData>,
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

export { runFullPipeline };
