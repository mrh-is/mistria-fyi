import { resolve } from "node:path";

import { hasText } from "#lib/utils/has-text.js";

import { CURRENT_GAME_VERSION } from "./game-version.js";

interface CliOptions {
  assetsDir?: string;
  /** Print {@link pipelineHelp} & stop. The other options aren't checked against each other. */
  help?: true;
  parseOnly: boolean;
  parseProfile?: "canonical";
  sprites: boolean;
  version?: string;
  villagerSpritesOnly: boolean;
}

/** Parses the pipeline's public CLI before reading game assets or writing outputs. */
const parseCliOptions = (args: readonly string[]): CliOptions => {
  const options: CliOptions = {
    parseOnly: false,
    sprites: false,
    villagerSpritesOnly: false,
  };
  const seen = new Set<string>();
  const readArgument = (arg: string): void => {
    if (!arg.startsWith("-")) {
      if (options.assetsDir !== undefined) {
        throw new Error("Pass at most one assets directory.");
      }
      options.assetsDir = arg;
      return;
    }
    const parts = arg.split("=", 2);
    const [name] = parts;
    const value = parts.at(1);
    if (seen.has(name)) {
      throw new Error(`Duplicate option: ${name}`);
    }
    seen.add(name);
    switch (name) {
      case "--help": {
        if (value !== undefined) {
          throw new Error(`Unknown option: ${arg}`);
        }
        options.help = true;
        break;
      }
      case "--parse-only": {
        if (value !== undefined) {
          throw new Error(`Unknown option: ${arg}`);
        }
        options.parseOnly = true;
        break;
      }
      case "--parse-profile": {
        if (value !== "canonical") {
          throw new Error(`Unknown parse profile: ${value ?? "(missing)"}`);
        }
        options.parseProfile = value;
        break;
      }
      case "--sprites": {
        if (value !== undefined) {
          throw new Error(`Unknown option: ${arg}`);
        }
        options.sprites = true;
        break;
      }
      case "--version": {
        if (!hasText(value)) {
          throw new Error("Pass --version=X.Y.Z or --version=current.");
        }
        options.version = value === "current" ? CURRENT_GAME_VERSION : value;
        break;
      }
      case "--villager-sprites-only": {
        if (value !== undefined) {
          throw new Error(`Unknown option: ${arg}`);
        }
        options.villagerSpritesOnly = true;
        break;
      }
      default: {
        throw new Error(`Unknown option: ${arg}`);
      }
    }
  };
  const passedArguments = args.filter((arg) => arg !== "--");
  for (const arg of passedArguments) {
    readArgument(arg);
  }
  if (options.help) {
    return options;
  }
  if (options.parseProfile && !options.parseOnly) {
    throw new Error("--parse-profile requires --parse-only.");
  }
  if (options.parseOnly && (options.sprites || options.villagerSpritesOnly)) {
    throw new Error("--parse-only cannot be combined with sprite extraction flags.");
  }
  if (options.sprites && options.villagerSpritesOnly) {
    throw new Error("Choose --sprites or --villager-sprites-only.");
  }
  return options;
};

/** The pipeline's flags & this machine's default paths, for `--help`. */
const pipelineHelp = (defaults: {
  dataDir: string;
  /** `undefined` where the game has no default install, such as Linux. */
  installDir: string | undefined;
  spritesDir: string;
}): string =>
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
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string => resolve(env.INIT_CWD ?? cwd, path);

export { parseCliOptions, pipelineHelp, resolveCallerPath };
export type { CliOptions };
