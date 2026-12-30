import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";

import { hasText } from "#lib/utils/has-text.js";

/**
 * Fields of Mistria's default Steam install location on Windows. Used as a last-resort fallback so
 * `pnpm run pipeline` works with no arguments and no `MISTRIA_ASSETS` on a stock Windows dev machine.
 */
const DEFAULT_WINDOWS_STEAM_ASSETS_DIR = String.raw`C:\Program Files (x86)\Steam\steamapps\common\Fields of Mistria`;

/** The folder inside the default Steam install's app bundle that holds `assets.zip` on macOS. */
const defaultMacSteamAssetsDir = (home = homedir()): string =>
  posix.join(
    home,
    "Library/Application Support/Steam/steamapps/common/Fields of Mistria",
    "Fields of Mistria.app/Contents/Resources",
  );

/** The default Steam install's `assets.zip` folder on Windows & macOS, the platforms the game ships on. */
const defaultSteamAssetsDir = (
  platform: NodeJS.Platform = process.platform,
  home = homedir(),
): string | undefined => {
  if (platform === "win32") {
    return DEFAULT_WINDOWS_STEAM_ASSETS_DIR;
  }
  if (platform === "darwin") {
    return defaultMacSteamAssetsDir(home);
  }
  return undefined;
};

const SEMVER = /^\d+\.\d+\.\d+$/u;

/** Reads `CFBundleShortVersionString` from an XML property list, the Mac build's game version. */
const readBundleVersion = (plist: string): string | undefined => {
  const version =
    /<key>CFBundleShortVersionString<\/key>\s*<string>(?<version>[^<]*)<\/string>/u.exec(
      plist,
    )?.[1];
  return version !== undefined && SEMVER.test(version) ? version : undefined;
};

const readWindowsGameVersion = (assetsZipPath: string): string | undefined => {
  const executablePath = join(dirname(assetsZipPath), "FieldsOfMistria.exe");
  if (!existsSync(executablePath)) {
    return undefined;
  }
  // PowerShell single-quoted strings escape a quote by doubling it.
  const quotedPath = executablePath.replaceAll("'", "''");
  const version = execFileSync(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Item -LiteralPath '${quotedPath}').VersionInfo.ProductVersion`,
    ],
    { encoding: "utf8" },
  ).trim();
  return SEMVER.test(version) ? version : undefined;
};

/**
 * Reads the installed game's version without opening or extracting `assets.zip`: the Windows
 * executable's Product Version, or the Mac app bundle's `Info.plist`.
 */
const readInstalledGameVersion = (
  assetsZipPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string | undefined => {
  if (!hasText(assetsZipPath)) {
    return undefined;
  }
  if (platform === "darwin") {
    // `assets.zip` sits in `<app>/Contents/Resources`, beside `<app>/Contents/Info.plist`.
    const plistPath = join(dirname(assetsZipPath), "..", "Info.plist");
    return existsSync(plistPath) ? readBundleVersion(readFileSync(plistPath, "utf8")) : undefined;
  }
  if (platform !== "win32") {
    return undefined;
  }
  return readWindowsGameVersion(assetsZipPath);
};

/**
 * Finds `assets.zip` alongside or one level above `assetsDir`, the two shapes callers pass: the
 * Steam install directory itself (zip is a direct child) or an assets root one level below it.
 * Returns `undefined` when neither location has the file, e.g. when the caller already has an
 * extracted `fiddle/` on disk instead.
 */
const resolveAssetsZipPath = (assetsDir: string): string | undefined => {
  const candidates = [resolve(assetsDir, "assets.zip"), resolve(assetsDir, "..", "assets.zip")];
  return candidates.find((candidate) => existsSync(candidate));
};

/**
 * The archive to read sprite PNGs from: one beside `assetsDir`, else the default Steam install's
 * when it is the same game version, so an extracted copy (such as `pipeline/input`) can still
 * emit sprites on a machine with the game installed. A different installed version is never mixed in.
 */
const resolveSpriteArchivePath = (assetsDir: string, version: string): string | undefined => {
  const beside = resolveAssetsZipPath(assetsDir);
  if (hasText(beside)) {
    return beside;
  }
  const installDir = defaultSteamAssetsDir();
  if (!hasText(installDir)) {
    return undefined;
  }
  const installed = resolve(installDir, "assets.zip");
  return existsSync(installed) && readInstalledGameVersion(installed) === version
    ? installed
    : undefined;
};

export {
  DEFAULT_WINDOWS_STEAM_ASSETS_DIR,
  defaultMacSteamAssetsDir,
  defaultSteamAssetsDir,
  readBundleVersion,
  readInstalledGameVersion,
  resolveAssetsZipPath,
  resolveSpriteArchivePath,
};
