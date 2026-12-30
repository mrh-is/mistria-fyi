import { resolve } from "node:path";

import { LOCALE_CODES } from "#lib/types/locale.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { BYTES_PER_KB } from "#lib/utils/units.js";

import type { assembleTrackerData } from "./assemble.js";
import type { LocaleChunk } from "./assemble/context.js";
import type { StagedFile } from "./emit/publish.js";
import { generateLocaleManifest } from "./localize/localize.js";
import { PIPELINE_ROOT } from "./pipeline-paths.js";

const APP_DATA_DIR = resolve(PIPELINE_ROOT, "..", "src", "lib", "data");

const OUTPUT_FILE = "tracker-data.json";

const stageLocaleManifest = (assetsDir: string, staged: Mutable<StagedFile[]>): void => {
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

/**
 * Stages one `src/lib/data/locales/<bcp47-tag>/<category>.json` chunk per locale. Chunks are
 * emitted for every locale including `en`, which is both a locale in its own right and the
 * fallback every other locale resolves through. Nothing is written until {@link publishFiles}.
 */
const stageLocaleChunks = (staged: Mutable<StagedFile[]>, { byLocale, category }: LocaleChunk) => {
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

export { APP_DATA_DIR, OUTPUT_FILE, stageTrackerFiles };
