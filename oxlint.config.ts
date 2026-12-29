// Oxlint lints every script: `.ts`, `.js`, `.svelte.ts`, and `.svelte` `<script>` blocks.
// Type-aware rules run through tsgolint, which covers everything except `.svelte` files.
// Svelte template rules live in eslint.config.js. tests/lint-ownership.test.ts pins that boundary.
// See docs/development-workflow.md#linting--formatting.
import { defineConfig } from "oxlint";

// The icon package's root re-exports thousands of modules, so import one icon's file.
const iconPackageRoot = {
  allowTypeImports: true,
  message: 'Import icons individually, e.g. from "@tabler/icons-svelte-runes/icons/x".',
  name: "@tabler/icons-svelte-runes",
};

// `type` leads a discriminated union, and `start` precedes `end`.
const domainGroups = {
  customGroups: [
    { elementNamePattern: "^start$", groupName: "range-start" },
    { elementNamePattern: "^end$", groupName: "range-end" },
    { elementNamePattern: "^type$", groupName: "type-discriminator" },
  ],
  groups: ["type-discriminator", "range-start", "range-end", "unknown"],
};

export default defineConfig({
  categories: {
    correctness: "error",
    pedantic: "error",
    perf: "error",
    style: "error",
    suspicious: "error",
  },
  env: { browser: true, builtin: true, node: true },
  // Oxlint also skips everything in .gitignore.
  ignorePatterns: [
    // Lint-ownership probes violate rules on purpose; tests/lint-ownership.test.ts lints them.
    "tests/lint-probes/",
    // Throwaway mockup generators kept beside a design package for reference, not app code.
    "docs/design/*/generator/",
    // A separate package with its own dependencies; `pnpm run fonts:lint` covers it.
    "scripts/locale-fonts/**",
  ],
  jsPlugins: ["eslint-plugin-perfectionist", "eslint-plugin-playwright"],
  options: { typeAware: true },
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "node", "jsdoc"],

  rules: {
    // Every category except `nursery` & `restriction` is on, and each rule starts with its default
    // options. The policy for turning one off is in docs/development-workflow.md#oxlint-rule-policy.

    // 1. Conflicts: another rule, a tool, or a platform such as SvelteKit makes the rule impossible to
    // follow. The comment names the other side.
    "eslint/init-declarations": "off", // unicorn/no-useless-undefined rejects `let x = undefined`, & no-useless-assignment rejects a placeholder.
    "eslint/no-ternary": "off", // unicorn/prefer-ternary.
    "eslint/no-underscore-dangle": "off", // SvelteKit requires `_` on extra route exports; eslint/no-unused-vars, on unused bindings.
    "eslint/require-await": "off", // typescript/require-await also knows when a function returns a promise.
    "eslint/sort-imports": "off", // The formatter sorts import statements; perfectionist sorts the names in them.
    "eslint/sort-keys": "off", // perfectionist/sort-objects, which allows domain groups.
    "import/no-named-export": "off", // SvelteKit reads `load`, `actions`, & other route exports by name.
    "unicorn/number-literal-case": "off", // The formatter, oxfmt, writes hex digits in lowercase.

    // 2. Backlog: wanted, but today's code breaks it. The sub-issues of #805 cover each one. Remove
    // the line when its findings are fixed.
    "eslint/max-depth": "off",
    "eslint/max-lines": "off",
    "eslint/max-lines-per-function": "off",
    "eslint/max-params": "off",
    "eslint/max-statements": "off",
    "eslint/no-inline-comments": "off",
    "eslint/prefer-named-capture-group": "off",
    "import/max-dependencies": "off",
    "promise/avoid-new": "off",
    "typescript/consistent-return": "off",
    "typescript/strict-boolean-expressions": "off",
    "typescript/strict-void-return": "off",
    "unicorn/max-nested-calls": "off",

    // 3. Preferences: nothing forces these. They're a last resort that the maintainer decides, and the
    // goal is none.
    "eslint/id-length": "off", // Short callback names (`c`, `x`) read fine in tight scopes.
    "eslint/no-continue": "off", // Guard-clause `continue` beats nested loop bodies.
    "eslint/no-magic-numbers": "off", // Game data and layout constants are self-describing in place.
    "import/exports-last": "off", // Exports sit beside their implementation.
    "import/group-exports": "off", // Same.
    "import/prefer-default-export": "off", // A named export keeps one name in every file that imports it.
    "jsdoc/require-param": "off", // TypeScript signatures document parameters; JSDoc is prose.
    "jsdoc/require-returns": "off", // Same.
    "typescript/prefer-readonly-parameter-types": "off", // Deep-readonly props & DOM types are impractical.
    "unicorn/no-null": "off", // DOM, JSON, and Svelte APIs speak `null`.

    // On, with an option that differs from the rule's default. Each option needs a reason, too.

    // A comment can continue the one above it, sit inside an expression, or start with a code name:
    // a path, file name, or identifier (`docs/sync.md`, `void_stone`, `localStorage`). Without the
    // pattern, the automatic fix capitalizes those names & the `svelte-ignore` directive. It also lets
    // through a first word with a period or slash inside, such as “e.g.” or “and/or”.
    "eslint/capitalized-comments": [
      "error",
      "always",
      {
        ignoreConsecutiveComments: true,
        ignoreInlineComments: true,
        ignorePattern: String.raw`svelte-ignore\b|\S*[._/]\w|[a-z]+[A-Z]`,
      },
    ],
    "eslint/func-style": ["error", "declaration", { allowArrowFunctions: true }], // Arrow functions are for callbacks & short helpers.
    "eslint/max-classes-per-file": ["error", { max: 7 }], // Error classes & test fakes live beside their users.
    "eslint/no-duplicate-imports": ["error", { allowSeparateTypeImports: true }], // import/consistent-type-specifier-style splits `import type` out.
    "eslint/one-var": ["error", "never"], // One declaration per statement.
    // Objects only: `const first = items[0]` reads better than `const [first] = items`.
    "eslint/prefer-destructuring": [
      "error",
      {
        AssignmentExpression: { array: false, object: false },
        VariableDeclarator: { array: false, object: true },
      },
    ],
    "import/no-namespace": ["error", { ignore: ["#lib/components/ui/**", "valibot"] }], // Component families, such as `Dialog.Root`; Valibot documents `* as v`.
    "import/no-unassigned-import": [
      "error",
      // The Node version guard, the theme store's startup, & jest-dom's matchers run on import.
      {
        allow: [
          "**/require-pinned-node",
          "**/require-pinned-node.js",
          "#lib/stores/theme.svelte.js",
          "@testing-library/jest-dom/vitest",
          "**/*.css",
        ],
      },
    ],
    // `ignore` replaces the default list. Wuchale & Vite directives must stay plain block comments.
    "jsdoc/no-bad-blocks": [
      "error",
      {
        ignore: [
          "__NO_SIDE_EFFECTS__",
          "__PURE__",
          "ts-check",
          "ts-expect-error",
          "ts-ignore",
          "ts-nocheck",
          "vite-ignore",
          "wc-context:",
          "wc-ignore",
          "wc-include",
        ],
      },
    ],
    "node/no-sync": ["error", { ignores: ["applySync", "flushSync", "progressSync"] }], // Svelte's `flushSync` & this app's save sync aren't blocking I/O.
    // A suppression has to say why; the default accepts three characters.
    "typescript/ban-ts-comment": ["error", { minimumDescriptionLength: 10 }],
    // The defaults let `string | undefined` be added to a string, which puts "undefined" in the text.
    "typescript/restrict-plus-operands": [
      "error",
      {
        allowAny: false,
        allowBoolean: false,
        allowNullish: false,
        allowNumberAndString: false,
        allowRegExp: false,
      },
    ],
    // A needless `default` would hide the next union member.
    "typescript/switch-exhaustiveness-check": [
      "error",
      { allowDefaultCaseForExhaustiveSwitch: false },
    ],
    "unicorn/no-useless-undefined": ["error", { checkArguments: false }], // TypeScript rejects a call that omits a required `T | undefined` parameter.

    // `restriction` rules, which no category turns on. Oxlint says not to enable that category as a
    // whole, so each rule here needs its own strong case.
    "eslint/no-console": "error",
    "eslint/no-param-reassign": "error",
    "import/extensions": ["error", "always", { ignorePackages: true }], // Node's ESM loader needs file extensions; package imports don't take them.
    "import/no-cycle": "error",
    "no-restricted-imports": ["error", { paths: [iconPackageRoot] }],
    "typescript/no-explicit-any": "error",
    "typescript/no-non-null-assertion": "error",
    "unicorn/no-abusive-eslint-disable": "error",

    // `nursery` rules, which no category turns on.
    "no-useless-assignment": "error",
    "typescript/no-unnecessary-condition": "error",
    "typescript/prefer-optional-chain": "error",

    // Sorting that oxfmt doesn't do. oxfmt sorts import statements, not the names inside them.
    "perfectionist/sort-enums": "error",
    "perfectionist/sort-exports": "error",
    "perfectionist/sort-interfaces": "error",
    "perfectionist/sort-intersection-types": "error",
    "perfectionist/sort-named-exports": "error",
    "perfectionist/sort-named-imports": "error",
    "perfectionist/sort-object-types": ["error", domainGroups],
    "perfectionist/sort-objects": ["error", { ...domainGroups, partitionByNewLine: true }],
    "perfectionist/sort-union-types": "error",
  },

  overrides: [
    {
      // Tests build fixtures by asserting: a partial object as a full type, or a literal as a
      // branded ID. A wrong assertion there fails the test, not a player. The pipeline & scripts
      // are deferred to #797.
      files: [
        "**/*.test.ts",
        "tests/**/*.ts",
        "src/lib/test-utils/**/*.ts",
        "src/vitest-cloudflare-workers.ts",
        "src/vitest-setup.ts",
        "relay/test-runtime.ts",
        "eslint-rules/**/*.ts",
        "pipeline/**/*.ts",
        "scripts/**/*.ts",
      ],
      rules: { "typescript/no-unsafe-type-assertion": "off" },
    },
    {
      // Vitest rules apply to unit tests only; Playwright specs under tests/ use a different API.
      files: ["**/*.test.ts"],
      plugins: ["vitest"],
      rules: {
        "vitest/consistent-test-it": ["error", { fn: "it", withinDescribe: "it" }], // The default outside `describe` is `test`; the repo uses `it`.
        // Assertion helpers are named `expect*`, like `expectDecodeError`.
        "vitest/expect-expect": ["error", { assertFunctionNames: ["expect", "expect*"] }],
        "vitest/no-hooks": ["error", { allow: ["beforeEach", "afterEach"] }], // They reset shared fakes; `beforeAll` & `afterAll` let tests share state.
        "vitest/prefer-lowercase-title": ["error", { ignore: ["describe"] }], // A `describe` title can start with a type or component name.
        // ESLint's RuleTester registers its own `describe`/`it` blocks.
        "vitest/require-hook": ["error", { allowedFunctionCalls: ["tester.run"] }],
        "vitest/valid-expect": ["error", { maxArgs: 2 }], // The second argument is the failure message.

        // 1. Conflicts, as in the main list.
        "vitest/no-importing-vitest-globals": "off", // vitest/prefer-importing-vitest-globals.
        "vitest/prefer-called-once": "off", // vitest/prefer-called-times states every count the same way.
        "vitest/prefer-expect-resolves": "off", // typescript/await-thenable rejects jest-dom matchers under `.resolves`.
        "vitest/prefer-to-be-falsy": "off", // vitest/prefer-strict-boolean-matchers (in the backlog) & the `toBe(false)` it keeps.
        "vitest/prefer-to-be-truthy": "off", // Same.

        // 2. Backlog.
        "vitest/max-expects": "off",
        "vitest/no-conditional-in-test": "off",
        "vitest/prefer-import-in-mock": "off",
        "vitest/prefer-strict-boolean-matchers": "off",
        "vitest/prefer-strict-equal": "off",
        "vitest/require-mock-type-parameters": "off",

        // 3. Preferences.
        "vitest/prefer-describe-function-title": "off", // Describe titles name behaviors, not only functions.
        "vitest/prefer-expect-assertions": "off", // Typed, synchronous assertions can't silently skip.
        "vitest/require-top-level-describe": "off", // Small test files don't need a wrapper.
      },
    },
    {
      // Playwright rules (eslint-plugin-playwright, loaded as an oxlint JS plugin) cover the browser
      // suites. Sleeps are never allowed; raw CSS & XPath locators are, only where a role or label
      // can't express the query.
      files: ["tests/**/*.spec.ts", "tests/accessibility/support/**/*.ts", "tests/pwa/**/*.ts"],
      rules: { "playwright/no-raw-locators": "error", "playwright/no-wait-for-timeout": "error" },
    },
    {
      // These suites inspect DOM structure that has no role or name: document metadata (seo) and
      // layout geometry on data-* hooks (geometry). Semantic locators can't reach it.
      files: [
        "tests/accessibility/geometry.spec.ts",
        "tests/accessibility/seo.spec.ts",
        "tests/accessibility/support/geometry.ts",
      ],
      rules: { "playwright/no-raw-locators": "off" },
    },
    {
      // Playwright specs drive one page through ordered steps, so their awaits are sequential.
      files: ["tests/**/*.spec.ts", "tests/pwa/**/*.ts"],
      rules: { "no-await-in-loop": "off" },
    },
    {
      // A `nursery` rule. TypeScript reports undefined names itself, so only untyped files need it.
      files: ["**/*.{js,cjs,mjs}"],
      rules: { "no-undef": "error" },
    },
    {
      files: ["**/*.svelte", "**/*.svelte.ts"],
      rules: {
        // `$props()` is destructured with `let`; ESLint's `svelte/prefer-const` knows the runes.
        "prefer-const": "off",
      },
    },
    {
      // Pipeline & scripts are CLI tools: console output is intentional, and game data is loosely
      // typed, so defensive checks against `unknown` casts are valid
      files: ["pipeline/**/*.ts", "scripts/**/*.ts"],
      rules: {
        "no-console": "off",
        "typescript/no-unnecessary-condition": "off",
      },
    },
    {
      // Node programs: tools, tests, & build steps. The app & relay code can't use these APIs.
      files: [
        "*.config.{js,ts}",
        "**/*.test.ts",
        "pipeline/**",
        "relay/test-runtime.ts",
        "scripts/**",
        "spikes/**",
        "src/hooks.server.ts",
        "src/lib/build/**",
        "src/lib/security/inline-scripts.ts",
        "src/lib/test-utils/**",
        "tests/**",
      ],
      rules: {
        "import/no-nodejs-modules": "off",
        "node/no-sync": "off",
      },
    },
    {
      // Tests spy on a module's exports & type its mock through a namespace import.
      files: ["**/*.test.ts"],
      rules: { "import/no-namespace": "off" },
    },
    {
      // The engine is pure domain logic: it must not reach up into stores, progress facades,
      // components, or messages, even for types. Shared domain types live in `src/lib/types/`.
      // Options replace the base rule's, so each layer's list includes the icon restriction.
      files: ["src/lib/engine/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [iconPackageRoot],
            patterns: [
              {
                message:
                  "The engine is pure domain logic; move shared types to src/lib/types/ and keep side effects and message lookups at store or component boundaries.",
                regex: String.raw`^(#lib/|(?:\.\./)+)(stores|progress|components|i18n)/`,
              },
            ],
          },
        ],
      },
    },
    {
      // Sync uses the progress facades; its transport & protocol modules do not import stores.
      files: ["src/lib/sync/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [iconPackageRoot],
            patterns: [
              {
                message:
                  "Sync consumes the narrow progress facades; keep direct store access in the progress layer.",
                regex: String.raw`^(#lib/|(?:\.\./)+)stores/`,
              },
            ],
          },
        ],
      },
    },
    {
      // `utils/` holds low-level helpers that every layer may import, so it must not reach up into
      // the layers built on it, even for types.
      files: ["src/lib/utils/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [iconPackageRoot],
            patterns: [
              {
                message:
                  "utils/ is for low-level helpers; code that needs components, stores, controllers, effects, sources, PWA, or presentation modules belongs in that layer instead.",
                regex: String.raw`^(#lib/|(?:\.\./)+)(components|stores|progress|controllers|effects|sources|pwa|presentation)/`,
              },
            ],
          },
        ],
      },
    },
  ],
});
