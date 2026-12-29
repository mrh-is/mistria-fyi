import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveVersionedAssetsDir } from "../parse/asset-input.js";
import { diffAtlases } from "./diff.js";
import { buildAtlas } from "./inventory.js";
import type { AssetAtlas } from "./inventory.js";
import { renderAtlas, renderDiff } from "./render.js";

const writeAtlasDiff = (diff: ReturnType<typeof diffAtlases>, outDir: string): void => {
  const stem = `diff-v${diff.before}-v${diff.after}`;
  writeFileSync(join(outDir, `${stem}.json`), `${JSON.stringify(diff, undefined, 2)}\n`);
  writeFileSync(join(outDir, `${stem}.md`), renderDiff(diff));
  console.log(`Wrote ${join(outDir, `${stem}.md`)}`);
  console.log(
    `  ${diff.files.added.length} files added, ${diff.files.removed.length} removed; ` +
      `${diff.fiddle.changed.length} fiddle roots with changed keys`,
  );
};

const writeAtlasComparison = (
  {
    root,
    outDir,
    version,
    compare,
  }: Readonly<{ compare: string; outDir: string; root: string; version: string }>,
  references: Parameters<typeof buildAtlas>[2],
  atlas: AssetAtlas,
): void => {
  const compareDir = resolveVersionedAssetsDir(root, compare);
  if (compareDir === resolveVersionedAssetsDir(root, version)) {
    throw new Error(`--compare needs a game-files root with vX.Y.Z folders; ${root} has none.`);
  }
  const before = writeAtlas(root, compare, { outDir, references });
  const diff = diffAtlases(before, atlas);
  writeAtlasDiff(diff, outDir);
};

interface AtlasDestination {
  readonly outDir: string;
  readonly references: Parameters<typeof buildAtlas>[2];
}

const writeAtlas = (
  root: string,
  version: string,
  { references, outDir }: AtlasDestination,
): AssetAtlas => {
  const atlas = buildAtlas(resolveVersionedAssetsDir(root, version), version, references);
  writeFileSync(join(outDir, `v${version}.json`), `${JSON.stringify(atlas, undefined, 2)}\n`);
  writeFileSync(join(outDir, `v${version}.md`), renderAtlas(atlas));
  const claimed = atlas.fiddle.filter((file) => file.claims.length > 0).length;
  console.log(`Wrote ${join(outDir, `v${version}.md`)}`);
  console.log(`  ${atlas.fiddle.length} fiddle roots, ${claimed} claimed by the pipeline`);
  return atlas;
};

export { writeAtlas, writeAtlasComparison };
