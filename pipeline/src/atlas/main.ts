/**
 * Inventories one game version's extracted assets, and optionally diffs it against another, into
 * the ignored `pipeline/output/asset-atlas/`. See docs/game-asset-format.md.
 */

import "../../../scripts/lib/require-pinned-node.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveCallerPath } from "../cli-options.js";
import { INPUT_ROOT } from "../parse/asset-input.js";
import { scanPipelineReferences } from "./claims.js";
import type { AtlasCliOptions } from "./cli-options.js";
import { assertInsideOutputRoot, parseAtlasCliOptions } from "./cli-options.js";
import { writeAtlas, writeAtlasComparison } from "./write-atlas.js";

const PIPELINE_SRC = fileURLToPath(new URL("..", import.meta.url));

const OUTPUT_ROOT = fileURLToPath(new URL("../../output", import.meta.url));

const DEFAULT_OUT_DIR = join(OUTPUT_ROOT, "asset-atlas");

const main = (options: AtlasCliOptions): void => {
  const root = options.assetsDir === undefined ? INPUT_ROOT : resolveCallerPath(options.assetsDir);
  const outDir =
    options.outDir === undefined
      ? DEFAULT_OUT_DIR
      : assertInsideOutputRoot(resolveCallerPath(options.outDir), OUTPUT_ROOT);
  const references = scanPipelineReferences(PIPELINE_SRC);
  mkdirSync(outDir, { recursive: true });

  const atlas = writeAtlas(root, options.version, { outDir, references });
  if (options.compare === undefined) {
    return;
  }

  writeAtlasComparison(
    { compare: options.compare, outDir, root, version: options.version },
    references,
    atlas,
  );
};

main(parseAtlasCliOptions(process.argv.slice(2)));
