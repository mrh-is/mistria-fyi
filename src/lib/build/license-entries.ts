import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { isRecord } from "../utils/record.js";

/**
 * Filenames that carry a license grant or notice: `LICENSE`, `LICENCE`, `COPYING`, or `NOTICE`, with
 * an optional `-<ID>` suffix (`LICENSE-MIT`, `LICENSE-APACHE-2.0`) & an optional prose extension.
 * Source files such as `license.js` are not notices.
 */
const LICENSE_FILE =
  /^(?:licen[cs]e|copying|notice)(?:-[a-z0-9+-]+(?:\.\d+)*)?(?:\.(?:md|txt|markdown|rst))?$/iu;

interface LicenseEntry {
  /** The `license` field of the package's `package.json`, when it declares one. */
  readonly declared: string | undefined;
  readonly name: string;
  /** Contents of each license or notice file found in the package root. */
  readonly texts: readonly string[];
  /** Empty for code copied into the project, which has no version of its own. */
  readonly version: string;
}

/**
 * The package root a bundled module belongs to: the nearest ancestor directory whose parent is
 * `node_modules` (or a scope directory inside it), so a nested `node_modules` resolves to the inner
 * package. Module ids use `/` on every platform, so this stays on `path.posix`. Returns `undefined`
 * for modules outside `node_modules`.
 */
const packageRootOf = (moduleId: string): string | undefined => {
  const file = cleanModuleId(moduleId);
  let directory = path.posix.dirname(file);
  while (directory !== path.posix.dirname(directory)) {
    const parent = path.posix.dirname(directory);
    if (path.posix.basename(parent) === "node_modules") {
      return directory;
    }
    if (
      path.posix.basename(parent).startsWith("@") &&
      path.posix.basename(path.posix.dirname(parent)) === "node_modules"
    ) {
      return directory;
    }
    directory = parent;
  }
  return undefined;
};

/** A module id without the virtual-module marker or a query/fragment suffix. */
const cleanModuleId = (moduleId: string): string =>
  moduleId.replace(/^\0/u, "").replace(/[?#].*$/u, "");

const declaredLicense = (manifest: Readonly<Record<string, unknown>>): string | undefined => {
  const { license, licenses } = manifest;
  if (typeof license === "string") {
    return license;
  }
  if (typeof license === "object" && license !== null && "type" in license) {
    return String(license.type);
  }
  if (Array.isArray(licenses)) {
    const types = licenses.map((entry: unknown) =>
      typeof entry === "object" && entry !== null && "type" in entry ? String(entry.type) : "",
    );
    return types.filter(Boolean).join(" OR ") || undefined;
  }
  return undefined;
};

/** Reads one package's name, version, declared license, & license files from its root. */
const readLicenseEntry = (root: string): LicenseEntry => {
  const manifestPath = path.join(root, "package.json");
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!isRecord(manifest)) {
    throw new TypeError(`${manifestPath} doesn't hold a JSON object.`);
  }
  const texts = readdirSync(root)
    .filter((file) => LICENSE_FILE.test(file) && statSync(path.join(root, file)).isFile())
    .toSorted(compareText)
    .map((file) => readFileSync(path.join(root, file), "utf8").trim())
    .filter((text) => text.length > 0);
  return {
    declared: declaredLicense(manifest),
    name: typeof manifest.name === "string" ? manifest.name : path.basename(root),
    texts,
    version: typeof manifest.version === "string" ? manifest.version : "0.0.0",
  };
};

/** Code-unit order, so the output never depends on the build machine's locale. */
const compareText = (left: string, right: string): number => {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
};

/** Drops repeat copies of one package version (pnpm can install the same version twice). */
const uniqueEntries = (entries: readonly LicenseEntry[]): LicenseEntry[] => [
  ...new Map(entries.map((entry) => [`${entry.name}@${entry.version}`, entry])).values(),
];

export { cleanModuleId, compareText, packageRootOf, readLicenseEntry, uniqueEntries };
export type { LicenseEntry };
