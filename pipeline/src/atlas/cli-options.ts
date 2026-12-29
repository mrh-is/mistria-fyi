import { isAbsolute, relative, sep } from "node:path";

import type { Mutable } from "#lib/utils/mutable.js";

import { CURRENT_GAME_VERSION } from "../game-version.js";

interface AtlasCliOptions {
  readonly assetsDir?: string;
  readonly compare?: string;
  readonly outDir?: string;
  readonly version: string;
}

const VERSION = /^\d+\.\d+\.\d+$/u;

const readNamedArgument = (arg: string, values: Mutable<Map<string, string>>): void => {
  const [name, value] = arg.split("=", 2);
  if (!["--compare", "--out", "--version"].includes(name)) {
    throw new Error(`Unknown option: ${arg}`);
  }
  if (values.has(name)) {
    throw new Error(`Duplicate option: ${name}`);
  }
  if (!value) {
    throw new Error(`Pass a value: ${name}=…`);
  }
  values.set(name, value);
};

const readAtlasOptions = (
  assetsDir: string | undefined,
  values: ReadonlyMap<string, string>,
): AtlasCliOptions => {
  const version = parseVersion(values.get("--version"), "--version");
  if (version === undefined) {
    throw new Error("Pass --version=X.Y.Z or --version=current.");
  }
  const compare = parseVersion(values.get("--compare"), "--compare");
  if (compare === version) {
    throw new Error("--compare must name a different version.");
  }
  return { assetsDir, compare, outDir: values.get("--out"), version };
};

/** Parses `pipeline:atlas` arguments before any game files are read. */
const parseAtlasCliOptions = (args: readonly string[]): AtlasCliOptions => {
  let assetsDir: string | undefined;
  const values = new Map<string, string>();
  const readArgument = (arg: string): void => {
    if (!arg.startsWith("-")) {
      if (assetsDir !== undefined) {
        throw new Error("Pass at most one game-files directory.");
      }
      assetsDir = arg;
      return;
    }
    readNamedArgument(arg, values);
  };
  const passedArguments = args.filter((arg) => arg !== "--");
  for (const arg of passedArguments) {
    readArgument(arg);
  }

  return readAtlasOptions(assetsDir, values);
};

/**
 * Confines a resolved output directory to the ignored output root, so the atlas never overwrites
 * files elsewhere.
 */
const assertInsideOutputRoot = (outDir: string, outputRoot: string): string => {
  const path = relative(outputRoot, outDir);
  if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error(`--out must be inside ${outputRoot}, not ${outDir}.`);
  }
  return outDir;
};

const parseVersion = (value: string | undefined, name: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const version = value === "current" ? CURRENT_GAME_VERSION : value.replace(/^v/u, "");
  if (!VERSION.test(version)) {
    throw new Error(`${name} must be X.Y.Z or current, not ${value}.`);
  }
  return version;
};

export { assertInsideOutputRoot, parseAtlasCliOptions };
export type { AtlasCliOptions };
