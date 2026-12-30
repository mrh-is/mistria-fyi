import { isRecord } from "#lib/utils/record.js";

import type { ParsedGameDataResult } from "./parse-fiddle.js";

/** How many files the canonical fiddle archive holds. */
const CANONICAL_FILE_COUNT = 298;

const CANONICAL_PATHS = ["items.other.cooked_dishes", "npcs.holt", "dungeons.dungeons.biomes"];

const checkRootProvenance = (
  data: ParsedGameDataResult["data"],
  path: string,
  file: string,
): void => {
  if (!file.endsWith(".toml")) {
    throw new Error(`Invalid TOML provenance for ${path}: ${file}`);
  }
  let current: unknown = data;
  for (const part of path.split(".")) {
    if (!isRecord(current)) {
      throw new Error(`Missing parsed root: ${path}`);
    }
    current = current[part];
  }
  if (!isRecord(current)) {
    throw new Error(`Missing parsed root: ${path}`);
  }
};

const checkCanonicalProfile = (parsed: ParsedGameDataResult): void => {
  if (parsed.fileCount !== CANONICAL_FILE_COUNT) {
    throw new Error(`Expected ${CANONICAL_FILE_COUNT} files, got ${parsed.fileCount}`);
  }
  for (const path of CANONICAL_PATHS) {
    let current: unknown = parsed.data;
    for (const part of path.split(".")) {
      current = isRecord(current) ? current[part] : undefined;
    }
    if (current === undefined) {
      throw new Error(`Missing representative path: ${path}`);
    }
  }
};

/**
 * Checks parser structure for any game version, with an optional profile for the canonical assets
 * (`CURRENT_GAME_VERSION`).
 */
export const checkParseSmoke = (parsed: ParsedGameDataResult, profile?: "canonical"): void => {
  if (parsed.fileCount === 0) {
    throw new Error("No TOML files were parsed.");
  }
  if (parsed.fileCount !== parsed.sourceFileByRootPath.size) {
    throw new Error("Parsed TOML count does not match source provenance.");
  }
  for (const [path, file] of parsed.sourceFileByRootPath) {
    checkRootProvenance(parsed.data, path, file);
  }
  if (profile === "canonical") {
    checkCanonicalProfile(parsed);
  }
};
