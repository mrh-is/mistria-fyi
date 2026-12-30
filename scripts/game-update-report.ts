import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { Mutable } from "#lib/utils/mutable.js";
import { TRACKER_DATA_PATH, readAtRef } from "#scripts/data-diff";
import { compareData } from "#scripts/game-update-report/compare-data";
import { renderReport } from "#scripts/game-update-report/render";
import type { SpriteCheck } from "#scripts/game-update-report/sprites";
import { checkSprites } from "#scripts/game-update-report/sprites";

/**
 * The game-update review report (#121), run as
 * `pnpm run game-update:report -- <baseline-ref> [--skip-sprites] [--out=<file>]`.
 *
 * It compares the tracker data at a baseline Git ref with the working copy & prints, as markdown
 * for the PR comment `docs/game-version-update-protocol.md` requires: the ID inventory by domain
 * (additions & removals), the contract-key changes (top-level keys & each domain's entity fields),
 * & the sprite deltas from the upload dry run. It exits 1 while that dry run lists pending
 * objects, so a report that exits 0 also proves production has every staged sprite. Renames are not
 * inferred: the protocol requires evidence, so the reviewer pairs removals with additions.
 */

interface ReportOptions {
  readonly baseRef: string;
  /** Where to write the report as UTF-8; standard output when absent. */
  readonly out?: string;
  readonly skipSprites: boolean;
  readonly spritesDirectory: string;
}

/** Whether the report passes: no pending sprite objects (a skipped check never fails). */
const reportPasses = (sprites: SpriteCheck): boolean =>
  sprites.kind === "skipped" || sprites.pending.length === 0;

/** Parses `<baseline-ref> [--skip-sprites] [--sprites=<dir>] [--out=<file>]`; `undefined` when invalid. */
const parseArgs = (argv: readonly string[], root: string): ReportOptions | undefined => {
  const options: Mutable<Omit<ReportOptions, "baseRef"> & Partial<ReportOptions>> = {
    skipSprites: false,
    spritesDirectory: path.join(root, "pipeline", "output", "sprites"),
  };
  for (const arg of argv.filter((value) => value !== "--")) {
    if (arg === "--skip-sprites") {
      options.skipSprites = true;
    } else if (arg.startsWith("--out=")) {
      options.out = path.resolve(arg.slice("--out=".length));
    } else if (arg.startsWith("--sprites=")) {
      options.spritesDirectory = path.resolve(arg.slice("--sprites=".length));
    } else if (arg.startsWith("-") || options.baseRef !== undefined) {
      return undefined;
    } else {
      options.baseRef = arg;
    }
  }
  const { baseRef } = options;
  return baseRef === undefined ? undefined : { ...options, baseRef };
};

const USAGE =
  "Usage: pnpm run game-update:report -- <baseline-ref> [--skip-sprites] [--sprites=<dir>] [--out=<file>]";

const writeReport = (report: string, out: string | undefined): void => {
  if (out === undefined) {
    process.stdout.write(report);
  } else {
    writeFileSync(out, report, "utf8");
  }
};

const runReport = async (root: string, options: ReportOptions): Promise<number> => {
  const base = readAtRef(root, options.baseRef);
  const head = JSON.parse(readFileSync(path.join(root, TRACKER_DATA_PATH), "utf8")) as unknown;
  const comparison = compareData(base, head);
  const sprites: SpriteCheck = options.skipSprites
    ? { kind: "skipped" }
    : await checkSprites(options.spritesDirectory, comparison);
  writeReport(renderReport(comparison, sprites, options.baseRef), options.out);
  if (reportPasses(sprites)) {
    return 0;
  }
  console.error("Sprites are pending upload; the report fails until the dry run lists nothing.");
  return 1;
};

const main = async (): Promise<number> => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const options = parseArgs(process.argv.slice(2), root);
  if (!options) {
    console.error(USAGE);
    return 2;
  }
  return runReport(root, options);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
export { parseArgs, reportPasses };
export type { ReportOptions };
