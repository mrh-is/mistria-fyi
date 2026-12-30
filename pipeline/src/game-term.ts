import "../../scripts/lib/require-pinned-node.js";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { LOCALE_CODES } from "#lib/types/locale.js";

import { CURRENT_GAME_VERSION } from "./game-version.js";
import { searchGameTerms } from "./localize/game-term-search.js";
import { readTranslationTable } from "./localize/localize.js";
import { INPUT_ROOT, versionedAssetsDir } from "./parse/asset-input.js";

/** Major, minor, & patch. */
const VERSION_PARTS = 3;

/**
 * The newest shared release, no newer than the supported one, that ships the English source caches
 * this search reads. From 1.0.9 the game ships none, so the search uses the last release that did.
 */
const newestVersionWithSourceCaches = (): string => {
  const candidates = readdirSync(INPUT_ROOT)
    .map((name) => /^v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$/u.exec(name))
    .filter((match) => match !== null)
    .map((match) => ({ parts: match.slice(1).map(Number), version: match[0].slice(1) }))
    .filter(({ version }) =>
      existsSync(join(versionedAssetsDir(INPUT_ROOT, version), "localization", "source_caches")),
    )
    .filter(({ parts }) => compareParts(parts, CURRENT_GAME_VERSION.split(".").map(Number)) <= 0)
    .toSorted((left, right) => compareParts(right.parts, left.parts));
  const newest = candidates.at(0);
  if (!newest) {
    throw new Error(`No release in ${INPUT_ROOT} has localization/source_caches/.`);
  }
  return newest.version;
};

const compareParts = (left: readonly number[], right: readonly number[]): number => {
  for (let index = 0; index < VERSION_PARTS; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
};

try {
  const query = process.argv
    .slice(2)
    .filter((arg, index) => index !== 0 || arg !== "--")
    .join(" ");
  const version = newestVersionWithSourceCaches();
  if (version !== CURRENT_GAME_VERSION) {
    console.log(
      `Game ${CURRENT_GAME_VERSION} ships no English source caches; searching game ${version}.\n`,
    );
  }
  const assetsDir = versionedAssetsDir(INPUT_ROOT, version);
  const matches = searchGameTerms(query, (language, directory) =>
    readTranslationTable(assetsDir, language, directory),
  );
  if (matches.length === 0) {
    console.log(`No English matches in game ${version} for ${JSON.stringify(query.trim())}.`);
  }
  for (const { key, sourceDifferences, text } of matches) {
    console.log(key);
    for (const locale of LOCALE_CODES) {
      const value = text[locale];
      console.log(`  ${locale}: ${value === undefined ? "(missing)" : JSON.stringify(value)}`);
      const source = sourceDifferences[locale];
      if (source !== undefined) {
        console.log(`    English source: ${JSON.stringify(source)}`);
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
