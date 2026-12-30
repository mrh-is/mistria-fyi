import { publishSprites } from "../emit/sprite-staging.js";
import { extractVillagerSprites } from "../emit/sprites.js";
import { extractVillagerIconSprites } from "../extract/villagers.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { SPRITES_OUTPUT_ROOT } from "../pipeline-paths.js";
import { logSpriteExtraction, reportMissingSprites } from "../pipeline-sprites.js";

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

export { runVillagerSpritesOnly };
