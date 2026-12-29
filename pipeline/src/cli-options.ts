import { resolve } from "node:path";

import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { CURRENT_GAME_VERSION } from "./game-version.js";

interface CliOptions {
  readonly assetsDir?: string;
  /** Print {@link pipelineHelp} & stop. The other options aren't checked against each other. */
  readonly help?: true;
  readonly parseOnly: boolean;
  readonly parseProfile?: "canonical";
  readonly sprites: boolean;
  readonly version?: string;
  readonly villagerSpritesOnly: boolean;
}

const readAssetsDirectory = (options: Mutable<CliOptions>, arg: string): void => {
  if (options.assetsDir !== undefined) {
    throw new Error("Pass at most one assets directory.");
  }
  options.assetsDir = arg;
};

const readBooleanFlag =
  (key: "help" | "parseOnly" | "sprites" | "villagerSpritesOnly") =>
  (options: Mutable<CliOptions>, value: string | undefined, arg: string): void => {
    if (value !== undefined) {
      throw new Error(`Unknown option: ${arg}`);
    }
    options[key] = true;
  };

const CLI_FLAGS = new Map<
  string,
  (options: Mutable<CliOptions>, value: string | undefined, arg: string) => void
>([
  ["--help", readBooleanFlag("help")],
  ["--parse-only", readBooleanFlag("parseOnly")],
  ["--sprites", readBooleanFlag("sprites")],
  ["--villager-sprites-only", readBooleanFlag("villagerSpritesOnly")],
  [
    "--parse-profile",
    (options, value) => {
      if (value !== "canonical") {
        throw new Error(`Unknown parse profile: ${value ?? "(missing)"}`);
      }
      options.parseProfile = value;
    },
  ],
  [
    "--version",
    (options, value) => {
      if (!hasText(value)) {
        throw new Error("Pass --version=X.Y.Z or --version=current.");
      }
      options.version = value === "current" ? CURRENT_GAME_VERSION : value;
    },
  ],
]);

const applyCliFlag = (
  arg: string,
  [name, value]: readonly string[],
  options: Mutable<CliOptions>,
): void => {
  const flag = CLI_FLAGS.get(name);
  if (!flag) {
    throw new Error(`Unknown option: ${arg}`);
  }
  flag(options, value, arg);
};

const readArgument = (
  arg: string,
  options: Mutable<CliOptions>,
  seen: Mutable<Set<string>>,
): void => {
  if (!arg.startsWith("-")) {
    readAssetsDirectory(options, arg);
    return;
  }
  const parts = arg.split("=", 2);
  const [name] = parts;
  if (seen.has(name)) {
    throw new Error(`Duplicate option: ${name}`);
  }
  seen.add(name);
  applyCliFlag(arg, parts, options);
};

const validateCliOptions = (options: CliOptions): void => {
  if (options.parseProfile && !options.parseOnly) {
    throw new Error("--parse-profile requires --parse-only.");
  }
  if (options.parseOnly && (options.sprites || options.villagerSpritesOnly)) {
    throw new Error("--parse-only cannot be combined with sprite extraction flags.");
  }
  if (options.sprites && options.villagerSpritesOnly) {
    throw new Error("Choose --sprites or --villager-sprites-only.");
  }
};

/** Parses the pipeline's public CLI before reading game assets or writing outputs. */
const parseCliOptions = (args: readonly string[]): CliOptions => {
  const options: Mutable<CliOptions> = {
    parseOnly: false,
    sprites: false,
    villagerSpritesOnly: false,
  };
  const seen = new Set<string>();
  const passedArguments = args.filter((arg) => arg !== "--");
  for (const arg of passedArguments) {
    readArgument(arg, options, seen);
  }
  if (options.help) {
    return options;
  }
  validateCliOptions(options);
  return options;
};

/** The pipeline's flags & this machine's default paths, for `--help`. */
const pipelineHelp = (
  defaults: Readonly<{
    dataDir: string;
    /** `undefined` where the game has no default install, such as Linux. */
    installDir: string | undefined;
    spritesDir: string;
  }>,
): string =>
  `Usage: pnpm run pipeline -- [<assets-dir | game-files-root>] [options]

Options:
  --version=X.Y.Z|current    Game version to stamp, & to pick under a game-files root
                             (current is ${CURRENT_GAME_VERSION})
  --sprites                  Also extract every sprite
  --villager-sprites-only    Extract only villager sprites
  --parse-only               Check that the data parses, & write nothing
  --parse-profile=canonical  With --parse-only, check the canonical fixture’s structure
  --help                     Show this help

A full run needs extracted assets. An install’s assets.zip works only with
--parse-only or --villager-sprites-only.

Default paths on this machine:
  Assets        MISTRIA_ASSETS, or else ${defaults.installDir ?? "none on this platform"}
  Tracker data  ${defaults.dataDir}
  Sprites       ${defaults.spritesDir}`;

/**
 * Resolves a user-supplied path against the directory the command was invoked from. The `pipeline`
 * script runs `cd pipeline` first, so the process cwd is not the caller's; pnpm records the
 * caller's directory in `INIT_CWD`.
 */
const resolveCallerPath = (
  path: string,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
  cwd: string = process.cwd(),
): string => resolve(env.INIT_CWD ?? cwd, path);

export { parseCliOptions, pipelineHelp, resolveCallerPath };
export type { CliOptions };
