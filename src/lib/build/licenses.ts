import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import type { Plugin, Rolldown } from "vite";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

import type { LicenseEntry } from "./license-entries.js";
import {
  cleanModuleId,
  compareText,
  packageRootOf,
  readLicenseEntry,
  uniqueEntries,
} from "./license-entries.js";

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
  readonly declared: string;
  /** Resolved when the bundle is generated, so a missing source fails the build, not the config. */
  readonly licenseText: () => string;
  readonly name: string;
  /** Project-relative directory (with a trailing `/`) holding the copied code. */
  readonly prefix: string;
}

interface LicensesPluginOptions {
  readonly allowlist?: Readonly<Record<string, string>>;
  /**
   * Project directories whose generated code comes from an installed package, keyed by prefix (for
   * example a generated dependency runtime). A bundled module under a prefix counts that package.
   */
  readonly generatedFrom?: Readonly<Record<string, string>>;
  /** Stylesheets (relative to the project root) whose bare `@import`s ship in the bundle. */
  readonly stylesheets?: readonly string[];
  /** Copied code, listed when at least one of its modules rendered into the bundle. */
  readonly vendored?: readonly VendoredSource[];
}

/** The modules that rendered code into a chunk. */
const renderedModuleIds = (bundle: DeepReadonly<Rolldown.OutputBundle>): string[] =>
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
  bundle: DeepReadonly<Rolldown.OutputBundle>,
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
  renderLicenses,
};
export type { LicensesPluginOptions, VendoredSource };
