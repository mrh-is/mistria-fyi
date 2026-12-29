import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import type { Plugin, Rolldown } from "vite";

import { isRecord } from "../utils/record.js";

/** Where the build publishes the notices; the About page links here. */
const LICENSES_FILE_NAME = "licenses.txt";

/**
 * Bundled packages whose license text is knowingly absent, keyed by package name, each with the
 * reason it was reviewed & accepted. Adding one is a deliberate decision: say where the license
 * text lives instead & why shipping without it is fine.
 */
const LICENSE_ALLOWLIST: Readonly<Record<string, string>> = {
  "@wuchale/svelte": "The reviewed upstream MIT license is included in the Wuchale runtime notice.",
  wuchale: "The reviewed upstream MIT license is included in the Wuchale runtime notice.",
};

/**
 * Filenames that carry a license grant or notice: `LICENSE`, `LICENCE`, `COPYING`, or `NOTICE`, with
 * an optional `-<ID>` suffix (`LICENSE-MIT`, `LICENSE-APACHE-2.0`) & an optional prose extension.
 * Source files such as `license.js` are not notices.
 */
const LICENSE_FILE =
  /^(?:licen[cs]e|copying|notice)(?:-[a-z0-9+-]+(?:\.\d+)*)?(?:\.(?:md|txt|markdown|rst))?$/iu;

interface LicenseEntry {
  /** The `license` field of the package's `package.json`, when it declares one. */
  declared: string | undefined;
  name: string;
  /** Contents of each license or notice file found in the package root. */
  texts: string[];
  /** Empty for code copied into the project, which has no version of its own. */
  version: string;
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

const declaredLicense = (manifest: Record<string, unknown>): string | undefined => {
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

/** Entries with no license text whose package the allowlist does not cover. */
const findMissingLicenses = (
  entries: readonly LicenseEntry[],
  allowlist: Readonly<Record<string, string>> = LICENSE_ALLOWLIST,
): LicenseEntry[] =>
  entries.filter((entry) => entry.texts.length === 0 && !Object.hasOwn(allowlist, entry.name));

const describeMissingLicenses = (missing: readonly LicenseEntry[]): string => {
  const list = missing
    .map((entry) => `  ${entry.name}@${entry.version} (declares ${entry.declared ?? "no license"})`)
    .join("\n");
  return (
    `Bundled packages ship no license text:\n${list}\n` +
    "Add a license file upstream, or list the package in LICENSE_ALLOWLIST " +
    "(src/lib/build/licenses.ts) with the reason it was reviewed."
  );
};

/** The width of the line between packages. */
const RULE_WIDTH = 72;

/** The `licenses.txt` body: one block per package, sorted by name & version. */
const renderLicenses = (
  entries: readonly LicenseEntry[],
  allowlist: Readonly<Record<string, string>> = LICENSE_ALLOWLIST,
): string => {
  const rule = "=".repeat(RULE_WIDTH);
  const blocks = entries
    .toSorted(
      (left, right) =>
        compareText(left.name, right.name) || compareText(left.version, right.version),
    )
    .map((entry) => {
      const heading = `${entry.name} ${entry.version}`.trim();
      const declared = entry.declared === undefined ? "" : `License: ${entry.declared}\n`;
      const reason = Object.hasOwn(allowlist, entry.name) ? (allowlist[entry.name] ?? "") : "";
      const body =
        entry.texts.length > 0
          ? entry.texts.join("\n\n")
          : `No license text is distributed with this package. ${reason}`.trim();
      return `${heading}\n${declared}\n${body}`;
    });
  return (
    "Open-source licenses for the packages bundled into the Mistria Field Guide client.\n\n" +
    `${rule}\n\n${blocks.join(`\n\n${rule}\n\n`)}\n`
  );
};

/**
 * Packages a stylesheet pulls in with a bare `@import "name"`. Tailwind & friends inline their CSS
 * into the client stylesheet without adding a JavaScript module, so the chunk scan never sees them.
 * Comments, relative paths, & URL imports (`https:`, `//host`) are not packages.
 */
const cssImportedPackages = (css: string): string[] => {
  const code = css.replaceAll(/\/\*[\s\S]*?\*\//gu, "");
  const names = new Set<string>();
  for (const match of code.matchAll(
    /@import\s+["'](?![a-z][a-z0-9+.-]*:)(?<name>@[^/"'\s]+\/[^/"'\s]+|[^@./"'\s][^/"'\s]*)/giu,
  )) {
    names.add(match[1]);
  }
  return [...names].toSorted(compareText);
};

const FENCE_LINE = "```\n";

/**
 * The first fenced code block under a Markdown heading, which is how `THIRD-PARTY-NOTICES.md` holds
 * a license text. Throws when the heading or its block is missing, so a reworded notice fails the
 * build instead of silently shipping without the text.
 */
const noticeBlock = (markdown: string, heading: string): string => {
  const start = markdown.indexOf(`\n${heading}\n`);
  const fence = start === -1 ? -1 : markdown.indexOf(FENCE_LINE, start);
  const end = fence === -1 ? -1 : markdown.indexOf("\n```", fence + FENCE_LINE.length);
  if (end === -1) {
    throw new Error(`No fenced license text under "${heading}".`);
  }
  return markdown.slice(fence + FENCE_LINE.length, end).trim();
};

/** Code copied into the project (not installed from npm) that carries its own license. */
interface VendoredSource {
  declared: string;
  /** Resolved when the bundle is generated, so a missing source fails the build, not the config. */
  licenseText: () => string;
  name: string;
  /** Project-relative directory (with a trailing `/`) holding the copied code. */
  prefix: string;
}

interface LicensesPluginOptions {
  allowlist?: Readonly<Record<string, string>>;
  /**
   * Project directories whose generated code comes from an installed package, keyed by prefix (for
   * example a generated dependency runtime). A bundled module under a prefix counts that package.
   */
  generatedFrom?: Readonly<Record<string, string>>;
  /** Stylesheets (relative to the project root) whose bare `@import`s ship in the bundle. */
  stylesheets?: readonly string[];
  /** Copied code, listed when at least one of its modules rendered into the bundle. */
  vendored?: readonly VendoredSource[];
}

/** The modules that rendered code into a chunk. */
const renderedModuleIds = (bundle: Rolldown.OutputBundle): string[] =>
  Object.values(bundle)
    .filter((output) => output.type === "chunk")
    .flatMap(({ modules }) => Object.entries(modules))
    .filter(([, { renderedLength }]) => renderedLength !== 0)
    .map(([id]) => id);

const vendoredEntry = ({ declared, licenseText, name }: VendoredSource): LicenseEntry => ({
  declared,
  name,
  texts: [licenseText()],
  version: "",
});

const installedRoot = (projectRoot: string, name: string): string =>
  realpathSync(path.join(projectRoot, "node_modules", name));

const stylesheetPackages = (projectRoot: string, stylesheet: string): string[] =>
  cssImportedPackages(readFileSync(path.resolve(projectRoot, stylesheet), "utf8"));

/** A license entry for everything the bundle ships; see {@link licensesPlugin}. */
const bundledEntries = (
  bundle: Rolldown.OutputBundle,
  projectRoot: string,
  {
    generatedFrom,
    stylesheets,
    vendored,
  }: Required<Pick<LicensesPluginOptions, "generatedFrom" | "stylesheets" | "vendored">>,
): LicenseEntry[] => {
  const posixRoot = projectRoot.replaceAll("\\", "/");
  const ids = renderedModuleIds(bundle);
  const roots = ids.map((id) => packageRootOf(id)).filter((root) => root !== undefined);
  const projectPaths = ids
    .filter((id) => packageRootOf(id) === undefined)
    .map((id) => path.posix.relative(posixRoot, cleanModuleId(id)));
  const isRendered = (prefix: string): boolean =>
    projectPaths.some((projectPath) => projectPath.startsWith(prefix));
  const packages = [
    ...Object.entries(generatedFrom)
      .filter(([prefix]) => isRendered(prefix))
      .map(([, name]) => name),
    ...stylesheets.flatMap((stylesheet) => stylesheetPackages(projectRoot, stylesheet)),
  ];
  const installed = packages.map((name) => installedRoot(projectRoot, name));
  return uniqueEntries([
    ...[...new Set([...roots, ...installed])].map((root) => readLicenseEntry(root)),
    ...vendored.filter(({ prefix }) => isRendered(prefix)).map((source) => vendoredEntry(source)),
  ]);
};

/**
 * Publishes `licenses.txt` with the client bundle & fails the build when a bundled package ships
 * no license text. "Bundled" means:
 *
 * - a package with at least one module that rendered code into a client chunk;
 * - a package a listed stylesheet `@import`s;
 * - a package behind generated project code (`generatedFrom`), or copied code (`vendored`), whose
 *   modules live in the project rather than `node_modules`.
 *
 * Known limits: CSS a JavaScript module imports (`import "pkg/style.css"`) is not a rendered module,
 * so list its stylesheet or package here if one appears. Only the client environment is scanned;
 * the service worker bundle imports nothing from `node_modules` today, & the server bundle is never
 * sent to players.
 */
const licensesPlugin = ({
  allowlist = LICENSE_ALLOWLIST,
  generatedFrom = {},
  stylesheets = [],
  vendored = [],
}: LicensesPluginOptions = {}): Plugin => {
  let projectRoot = process.cwd();

  return {
    apply: "build",
    configResolved(config) {
      projectRoot = config.root;
    },
    generateBundle(_options, bundle) {
      if (this.environment.name !== "client") {
        return;
      }
      const entries = bundledEntries(bundle, projectRoot, { generatedFrom, stylesheets, vendored });
      const missing = findMissingLicenses(entries, allowlist);
      if (missing.length > 0) {
        this.error(describeMissingLicenses(missing));
      }
      this.emitFile({
        fileName: LICENSES_FILE_NAME,
        source: renderLicenses(entries, allowlist),
        type: "asset",
      });
    },
    name: "mfg:licenses",
  };
};

export {
  cssImportedPackages,
  describeMissingLicenses,
  findMissingLicenses,
  LICENSE_ALLOWLIST,
  LICENSES_FILE_NAME,
  licensesPlugin,
  noticeBlock,
  packageRootOf,
  readLicenseEntry,
  renderLicenses,
  uniqueEntries,
};
export type { LicenseEntry, LicensesPluginOptions, VendoredSource };
