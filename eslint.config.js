// ESLint reads only `.svelte` files, because Oxlint can't read their templates. Oxlint
// (`oxlint.config.ts`) lints every script, including `<script>` blocks. See docs/development-workflow.md#linting--formatting.
import { loadConfig } from "@sveltejs/load-config";
import svelte from "eslint-plugin-svelte";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import globals from "globals";
import { fileURLToPath } from "node:url";
import ts from "typescript-eslint";

// Node strips the types when it imports this TypeScript module.
import noRawInternalHref from "./eslint-rules/no-raw-internal-href.ts";
import noUntokenedClasses from "./eslint-rules/no-untokened-classes.ts";

// SvelteKit 3 reads its config from the `sveltekit()` plugin in vite.config.ts, flattened (no `kit`).
const loadedConfig = await loadConfig("./", { traverse: false });
if (!loadedConfig || !("config" in loadedConfig)) {
  throw new Error("Could not load the SvelteKit config from vite.config.ts");
}
const svelteConfig = loadedConfig.config;

// One plugin object: flat config rejects two different definitions of the same plugin name.
const localPlugin = {
  rules: {
    "no-raw-internal-href": noRawInternalHref,
    "no-untokened-classes": noUntokenedClasses,
  },
};

const gitignorePath = fileURLToPath(new URL(".gitignore", import.meta.url));

// eslint-plugin-svelte reads only these fields. Passing the whole config breaks `eslint --cache`,
// which serializes parser options and can't handle `kit.typescript.config`'s function value.
const lintSvelteConfig = {
  compilerOptions: svelteConfig.compilerOptions,
  kit: { files: svelteConfig.files },
  onwarn: svelteConfig.onwarn,
  warningFilter: svelteConfig.warningFilter,
};

export default defineConfig(
  includeIgnoreFile(gitignorePath),
  ...svelte.configs.recommended,
  // Formatting belongs to oxfmt.
  ...svelte.configs.prettier,
  {
    files: ["**/*.svelte"],
    languageOptions: {
      // Browser only: ESLint lints just Svelte files, which run in the client (or SSR), so
      // `process` & `Buffer` should be flagged. Node code is linted by oxlint.
      globals: { ...globals.browser },
      parserOptions: {
        extraFileExtensions: [".svelte"],
        parser: ts.parser,
        svelteConfig: lintSvelteConfig,
      },
    },
    plugins: { "@typescript-eslint": ts.plugin, local: localPlugin },
    rules: {
      // Oxlint sees only the `<script>` block, so it can't tell when a variable is used only in the
      // template and skips the check in `.svelte` files. svelte-eslint-parser's scope analysis can.
      // `_` marks a binding that's unused on purpose, which Oxlint allows by default & ESLint doesn't.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "local/no-raw-internal-href": "error",
      // `docs/agent-reference.md`, code conventions: destructure `$props()` with `let` so the bindings
      // stay reassignable. Oxlint doesn't have this rule.
      "no-restricted-syntax": [
        "error",
        {
          message: "Destructure `$props()` with `let`, not `const` (docs/agent-reference.md).",
          selector:
            'VariableDeclaration[kind="const"] > VariableDeclarator[init.callee.name="$props"]',
        },
      ],
      // Oxlint reports runes such as `$state` as undefined. The browser-only `globals` above also let
      // this flag `process` & `Buffer` in client code.
      "no-undef": "error",
      // Without type information, this rule can't see that `localizedHref()` returns a resolved
      // path, so it flags every localized link. `local/no-raw-internal-href` guards `href` instead.
      "svelte/no-navigation-without-resolve": "off",
      // Oxlint skips `prefer-const` in `.svelte` files, since a template can assign a variable. The
      // Svelte-aware version can see that, & it exempts `$props()`.
      "svelte/prefer-const": "error",
    },
  },
  {
    files: ["src/**/*.svelte"],
    ignores: ["src/lib/components/ui/**", "**/*.test-harness.svelte"],
    rules: { "local/no-untokened-classes": "error" },
  },
);
