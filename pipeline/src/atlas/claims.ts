import { readFileSync, readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";

import type { Mutable } from "#lib/utils/mutable.js";

import { toPosixPath } from "../../../scripts/lib/paths.js";
import { compareStrings } from "../ordering.js";

/** A dotted fiddle path that one pipeline module names in its source. */
interface PipelineReference {
  readonly module: string;
  readonly reference: string;
}

/** How a module reaches a fiddle root: by naming it or a path inside it, or through an ancestor. */
type ClaimVia = "ancestor" | "path";

/** A pipeline module whose source names a fiddle root, a path inside it, or an ancestor of it. */
interface PipelineClaim {
  readonly module: string;
  readonly reference: string;
  readonly via: ClaimVia;
}

const DOTTED_PATH = /^[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)+$/u;
const PATH_SEGMENTS = /^[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*$/u;
const TEMPLATE_HEAD = /^(?<path>[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*)\.$/u;
// A dotted literal ending in one of these names a file (`"player_assets.toml"`), not a fiddle path.
const FILE_EXTENSIONS = new Set([
  "cjs",
  "csv",
  "exe",
  "gml",
  "html",
  "js",
  "json",
  "md",
  "mjs",
  "png",
  "sav",
  "svg",
  "tmx",
  "toml",
  "ts",
  "tsx",
  "tx",
  "txt",
  "webp",
  "yaml",
  "yml",
  "zip",
]);

const addFiddleCallPaths = (
  args: readonly ts.Expression[],
  references: Mutable<Set<string>>,
): void => {
  const addPathArgument = (index: number, argument: ts.Expression): void => {
    const next = args.at(index + 1);
    if (!isFiddle(argument) || next === undefined) {
      return;
    }
    const named = literalPath(next, PATH_SEGMENTS);
    if (named !== undefined) {
      references.add(named);
    }
  };
  for (const [index, argument] of args.entries()) {
    addPathArgument(index, argument);
  }
};

const addNodePaths = (node: ts.Node, references: Mutable<Set<string>>): void => {
  const path = fiddlePath(node);
  // Only the outermost access of a chain: `fiddle.dungeons.misc`, not also `fiddle.dungeons`.
  if (path !== undefined && fiddlePath(node.parent) === undefined) {
    references.add(path);
  }
  if (ts.isCallExpression(node)) {
    addFiddleCallPaths(node.arguments, references);
  }
  const literal = literalPath(node, DOTTED_PATH);
  if (literal !== undefined) {
    references.add(literal);
  }
};

/**
 * Extracts candidate dotted fiddle paths from one module's syntax tree, so comments & the text of
 * messages never count. It finds access chains on a `fiddle` value (`fiddle.dungeons?.misc`), a
 * string passed right after a `fiddle` argument (`nestedTableKeys(fiddle, "object_prototypes")`),
 * whole dotted string literals (`"ui.skill_menu.defaults"`), & template prefixes
 * (`` `quests.${type}` ``).
 */
const referencesInSource = function referencesInSource(source: string): string[] {
  const file = ts.createSourceFile("module.ts", source, ts.ScriptTarget.Latest, true);
  const references = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      return;
    }
    addNodePaths(node, references);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...references].toSorted(compareStrings);
};

const literalText = (node: ts.Expression): string | undefined =>
  ts.isStringLiteral(node) ? node.text : undefined;

/** The dotted path an access chain on a `fiddle` value reaches, or undefined. */
const fiddlePath = (node: ts.Node | undefined): string | undefined => {
  if (
    node === undefined ||
    (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node))
  ) {
    return undefined;
  }
  const name = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : literalText(node.argumentExpression);
  if (name === undefined) {
    return undefined;
  }
  if (isFiddle(node.expression)) {
    return name;
  }
  const base = fiddlePath(node.expression);
  return base === undefined ? undefined : `${base}.${name}`;
};

/** `fiddle` itself, or a property named `fiddle` (`context.fiddle`). */
const isFiddle = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && node.text === "fiddle") ||
  (ts.isPropertyAccessExpression(node) && node.name.text === "fiddle");

/** A string literal's dotted path, or a template's literal prefix, when it looks like one. */
const literalPath = (node: ts.Node, pattern: RegExp): string | undefined => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const extension = node.text.slice(node.text.lastIndexOf(".") + 1);
    if (!pattern.test(node.text) || FILE_EXTENSIONS.has(extension)) {
      return undefined;
    }
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return TEMPLATE_HEAD.exec(node.head.text)?.[1];
  }
  return undefined;
};

/**
 * Statically scans the pipeline's non-test TypeScript for dotted fiddle paths. This approximates
 * which modules read which roots; it cannot follow paths built from variables.
 */
const scanPipelineReferences = (srcDir: string): PipelineReference[] => {
  const references: PipelineReference[] = [];
  const entries = readdirSync(srcDir, { recursive: true, withFileTypes: true });
  const addModuleReferences = (entry: Readonly<Dirent>): void => {
    const module = toPosixPath(relative(srcDir, join(entry.parentPath, entry.name)));
    if (module.startsWith("atlas/")) {
      return;
    }
    const source = readFileSync(join(entry.parentPath, entry.name), "utf8");
    for (const reference of referencesInSource(source)) {
      references.push({ module, reference });
    }
  };
  const moduleFiles = entries.filter((entry) => entry.isFile() && isScannedModule(entry.name));
  for (const entry of moduleFiles) {
    addModuleReferences(entry);
  }
  return references.toSorted(
    (left, right) =>
      compareStrings(left.module, right.module) || compareStrings(left.reference, right.reference),
  );
};

const isScannedModule = (name: string): boolean =>
  name.endsWith(".ts") &&
  !name.endsWith(".test.ts") &&
  !name.startsWith("test-helpers") &&
  name !== "assets-test-setup.ts";

/**
 * Lists the modules that claim a fiddle root, with how each reaches it: `path` when the reference
 * is the root or a path inside it, `ancestor` when it names an ancestor (`fiddle.items` for
 * `items.fish.river`). An ancestor claim means the module holds the parent table; it may read every
 * child or only some.
 */
const claimsFor = (rootPath: string, references: readonly PipelineReference[]): PipelineClaim[] => {
  const claims = new Map<string, PipelineClaim>();
  const addClaim = (module: string, reference: string): void => {
    let via: ClaimVia;
    if (reference === rootPath || isAncestor(rootPath, reference)) {
      via = "path";
    } else if (isAncestor(reference, rootPath)) {
      via = "ancestor";
    } else {
      return;
    }
    claims.set(`${module}\n${reference}`, { module, reference, via });
  };
  for (const { module, reference } of references) {
    addClaim(module, reference);
  }
  return [...claims.values()].toSorted(
    (left, right) =>
      compareStrings(left.module, right.module) || compareStrings(left.reference, right.reference),
  );
};

const isAncestor = (ancestor: string, descendant: string): boolean =>
  descendant.startsWith(`${ancestor}.`);

export { claimsFor, referencesInSource, scanPipelineReferences };
export type { ClaimVia, PipelineClaim, PipelineReference };
