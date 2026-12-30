import "#scripts/lib/require-pinned-node";
import { relative } from "node:path";
import { pathToFileURL } from "node:url";

import { runPnpm } from "#scripts/lib/agent-hook";

interface LintTools {
  readonly eslint: readonly string[];
  readonly format: readonly string[];
  readonly oxlint: readonly string[];
  readonly stylelint: readonly string[];
}

const DIRECTIVES = ["exec", "node", "scripts/check-lint-directives.ts"];
const VENDORED_ASSETS = ["exec", "node", "scripts/check-vendored-assets.ts"];
const LINT_SHELL = ["run", "lint:shell"];

const lintTools = (fix: boolean): LintTools => ({
  eslint: [
    "exec",
    "eslint",
    "--cache",
    "--cache-location",
    "node_modules/.cache/eslint/",
    fix ? "--fix" : "--max-warnings=0",
  ],
  format: ["exec", "oxfmt", ...(fix ? [] : ["--check"])],
  oxlint: [
    "exec",
    "oxlint",
    "--type-aware",
    "--disable-nested-config",
    fix ? "--fix" : "--deny-warnings",
  ],
  stylelint: ["exec", "stylelint", fix ? "--fix" : "--max-warnings=0"],
});

const fileCommands = (files: readonly string[], fix: boolean): (readonly string[])[] => {
  const { eslint, format, oxlint, stylelint } = lintTools(fix);
  const scriptFiles = files.filter((file) => /\.(?:[cm]?[jt]sx?|svelte)$/u.test(file));
  const svelteFiles = files.filter((file) => file.endsWith(".svelte"));
  const styleFiles = files.filter((file) => /^src[/\\].*\.(?:css|svelte)$/u.test(file));
  return [
    [...format, "--no-error-on-unmatched-pattern", "--", ...files],
    // A changed file that oxlint ignores (a design generator) selects nothing.
    ...(scriptFiles.length > 0
      ? [[...oxlint, "--no-error-on-unmatched-pattern", "--", ...scriptFiles]]
      : []),
    ...(svelteFiles.length > 0 ? [[...eslint, "--", ...svelteFiles]] : []),
    ...(styleFiles.length > 0 ? [[...stylelint, "--", ...styleFiles]] : []),
    ...(!fix && scriptFiles.length > 0 ? [[...DIRECTIVES, "--", ...scriptFiles]] : []),
    ...(fix ? [] : [[...VENDORED_ASSETS, "--", ...files]]),
    ...(!fix && files.some((file) => file.endsWith(".sh")) ? [LINT_SHELL] : []),
  ];
};

/**
 * Decides which files go to which lint tool, for `pnpm run lint`, the pre-commit hook, & a named set
 * of changed files. Paths are relative to the repository root.
 */
const lintCommands = (
  files: readonly string[] | undefined,
  fix: boolean,
): (readonly string[])[] => {
  if (files !== undefined) {
    return files.length === 0 ? [] : fileCommands(files, fix);
  }
  const { eslint, format, oxlint, stylelint } = lintTools(fix);
  return [
    format,
    oxlint,
    [...eslint, "**/*.svelte"],
    [...stylelint, "src/**/*.{css,svelte}"],
    ...(fix ? [] : [DIRECTIVES, VENDORED_ASSETS, LINT_SHELL]),
  ];
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const fix = args[0] === "--fix";
  if (fix) {
    args.shift();
  }
  if (args.length > 0 && args[0] !== "--files") {
    throw new Error("Usage: lint-files.ts [--fix] [--files <paths...>]");
  }
  // The pre-commit hook's lint-staged passes absolute paths.
  const files =
    args[0] === "--files" ? args.slice(1).map((file) => relative(process.cwd(), file)) : undefined;
  for (const command of lintCommands(files, fix)) {
    const result = runPnpm(command, process.cwd());
    process.stdout.write(result.output);
    if (result.status !== 0) {
      process.exitCode = result.status;
      break;
    }
  }
}

export { lintCommands };
