/**
 * Audits sprite coverage from the generated tracker data: every Everything row without a sprite,
 * grouped by category, with why, and every Renown reward's sprite. Markdown on stdout.
 *
 *   pnpm run sprites:report                  rows without a sprite & the Renown rewards
 *   pnpm run sprites:report -- --staged      also checks each sprite against pipeline/output/sprites
 *   pnpm run sprites:report -- --remote      also checks each sprite against the production bucket
 *
 * Exits nonzero when a row has neither a sprite nor a no-art entry, or a checked sprite is missing.
 */
import "#scripts/lib/require-pinned-node";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PRODUCTION_ASSET_ORIGIN } from "#lib/asset-origin.js";
import {
  everythingSpriteKeys,
  everythingSpriteRows,
  renownRewardSprites,
} from "#lib/sprites/everything-sprites.js";
import type { EverythingSpriteRow } from "#lib/sprites/everything-sprites.js";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REMOTE_CONCURRENCY = 16;

/** One category's rows without a sprite, grouped by the reason. */
const formatCategory = (category: string, rows: readonly EverythingSpriteRow[]): string[] => {
  const byReason = Map.groupBy(rows, ({ art }) =>
    art?.kind === "none" ? art.reason : "**Gap:** no sprite & no no-art entry.",
  );
  return [
    `### ${category} (${String(rows.length)})`,
    "",
    ...[...byReason].flatMap(([reason, reasonRows]) => [
      `- ${reason} (${String(reasonRows.length)})`,
      `  - ${reasonRows.map(({ id }) => `\`${id}\``).join(", ")}`,
    ]),
    "",
  ];
};

const formatMissingFiles = (keys: readonly string[]): string[] =>
  keys.length === 0
    ? []
    : [
        `## Missing sprite files (${String(keys.length)})`,
        "",
        ...keys.map((key) => `- \`${key}\``),
        "",
      ];

/** The report's Markdown: placeholder rows & gaps by category, then the Renown rewards. */
const formatSpriteReport = (
  rows: readonly EverythingSpriteRow[],
  renown: readonly Readonly<{
    id: string;
    level: number;
    sprite?: Readonly<{ id: string; kind: string }>;
  }>[],
  missingKeys: readonly string[] = [],
): string => {
  const withoutArt = rows.filter(({ art }) => art?.kind !== "sprite");
  const byCategory = [...Map.groupBy(withoutArt, ({ category }) => category)].toSorted(
    ([left], [right]) => left.localeCompare(right),
  );
  return [
    "# Sprite coverage",
    "",
    `${String(rows.length - withoutArt.length)} of ${String(rows.length)} Everything rows have a sprite.`,
    "",
    "## Rows without a sprite",
    "",
    ...(byCategory.length === 0 ? ["None.", ""] : []),
    ...byCategory.flatMap(([category, categoryRows]) => formatCategory(category, categoryRows)),
    "## Renown rewards",
    "",
    ...renown.map(
      ({ id, level, sprite }) =>
        `- Level ${String(level)}: \`${id}\` → ${sprite ? `\`${sprite.kind}/${sprite.id}\`` : "no sprite"}`,
    ),
    "",
    ...formatMissingFiles(missingKeys),
  ].join("\n");
};

const missingStaged = (keys: readonly string[], spritesDir: string): string[] =>
  keys.filter((key) => !existsSync(join(spritesDir, `${key}.webp`)));

const missingRemote = async (keys: readonly string[]): Promise<string[]> => {
  const missing: string[] = [];
  const queue = [...keys];
  const worker = async (): Promise<void> => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each worker checks its keys in turn
      const response = await fetch(`${PRODUCTION_ASSET_ORIGIN}/sprites/${key}.webp`, {
        method: "HEAD",
      });
      if (!response.ok) {
        missing.push(`${key} (HTTP ${String(response.status)})`);
      }
    }
  };
  await Promise.all(Array.from({ length: REMOTE_CONCURRENCY }, worker));
  return missing.toSorted();
};

const main = async (): Promise<void> => {
  const args = new Set(process.argv.slice(2));
  const rows = everythingSpriteRows();
  const keys = everythingSpriteKeys();
  const missing = [
    ...(args.has("--staged")
      ? missingStaged(keys, join(REPO_ROOT, "pipeline/output/sprites"))
      : []),
    ...(args.has("--remote") ? await missingRemote(keys) : []),
  ];
  console.log(formatSpriteReport(rows, renownRewardSprites(), missing));
  if (rows.some(({ art }) => !art) || missing.length > 0) {
    process.exitCode = 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

export { formatSpriteReport };
