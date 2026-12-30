// Oxlint lints every script: `.ts`, `.js`, `.svelte.ts`, and `.svelte` `<script>` blocks.
// Type-aware rules run through tsgolint, which covers everything except `.svelte` files.
// ESLint reads `.svelte` files, for the rules that need the template; see eslint.config.js. tests/lint-ownership.test.ts pins that boundary.
// See docs/development-workflow.md#linting--formatting.
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import { defineConfig } from "oxlint";
import type { OxlintConfig } from "oxlint";

// The icon package's root re-exports thousands of modules, so import one icon's file.
const iconPackageRoot = {
  allowTypeImports: true,
  message: 'Import icons individually, e.g. from "@tabler/icons-svelte-runes/icons/x".',
  name: "@tabler/icons-svelte-runes",
};

type Rules = NonNullable<OxlintConfig["rules"]>;

// Every category except `nursery` & `restriction` is on, and each rule starts with its default
// options. The policy for turning one off is in docs/development-workflow.md#oxlint-rule-policy.

// 1. Conflicts: another rule, a tool, or a platform such as SvelteKit makes the rule impossible to
// follow. The comment names the other side.
const conflicts: Rules = {
  // `unicorn/no-useless-undefined` rejects `let x = undefined`, & `no-useless-assignment` rejects a
  // placeholder.
  "eslint/init-declarations": "off",
  // `unicorn/prefer-ternary`.
  "eslint/no-ternary": "off",
  // `typescript/promise-function-async` makes a function that returns a promise `async`, &
  // `typescript/return-await` rejects the `await`.
  "eslint/require-await": "off",
  // A module has one default export, so a file with a function & its types needs names. SvelteKit
  // reads route exports by name, too.
  "import/no-named-export": "off",
  // `typescript/switch-exhaustiveness-check` rejects the `default` it wants in an exhaustive
  // `switch`, & `unicorn/no-useless-undefined` rejects `return undefined`. TypeScript’s
  // `noImplicitReturns` checks for a missing return.
  "typescript/consistent-return": "off",
  // The formatter, oxfmt, writes hex digits in lowercase.
  "unicorn/number-literal-case": "off",
};

// 2. Preferences: nothing forces these. They're a last resort that the maintainer decides, and the
// goal is none.
const preferences: Rules = {
  // A named export keeps one name in every file that imports it.
  "import/prefer-default-export": "off",
};

// `typescript/prefer-readonly-parameter-types` accepts these types by name, wherever they come from.
// `Mutable` & `Stateful` mark what a function changes on purpose. The rule would report the others
// even though nothing in them can change.
const ourTypes = ["Brand", "CspDirectives", "Mutable", "ReadonlyMap", "ReadonlySet", "Stateful"];
// Their packages accept only the changeable type, so a read-only version couldn't be passed on.
const packageTypes = ["CatalogModule", "Expression", "GenericSchema", "Runtime", "SvelteAttribute"];
const allow = [
  // The platform's own types, such as `Element` & `Uint8Array`, have methods that change them, and
  // most have no read-only version. Arrays, maps, & sets do.
  ...Object.keys({ ...globals.browser, ...globals.builtin, ...globals.serviceworker }),
  "Buffer",
  "Iterable",
  "RequestInit",
  ...ourTypes,
  ...packageTypes,
].filter((name) => !/^(?:Array|(?:Weak)?(?:Map|Set))$/u.test(name));

// On, with an option that differs from the rule's default. Each option needs a reason, too.
const withOptions: Rules = {
  // A `//` comment often continues on the next line, & Svelte only reads its directive in lowercase.
  // Block comments use the defaults.
  "eslint/capitalized-comments": [
    "error",
    "always",
    { line: { ignoreConsecutiveComments: true, ignorePattern: "svelte-ignore" } },
  ],
  // The DOM, Playwright, & canvas-confetti name coordinates `x` & `y`.
  "eslint/id-length": ["error", { exceptions: ["x", "y"] }],
  // Counting comments would reward deleting them, & counting blank lines would reward cramming.
  "eslint/max-lines": ["error", { skipBlankLines: true, skipComments: true }],
  // `import/consistent-type-specifier-style` splits `import type` out.
  "eslint/no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
  // Vite & Wuchale only read these directives beside the code they mark.
  "eslint/no-inline-comments": ["error", { ignorePattern: "@(?:vite-ignore|wc-)" }],
  // These numbers are steps, offsets, & halves. A union type like `2 | 3 | 4` can't use a constant.
  "eslint/no-magic-numbers": ["error", { ignore: [-1, 0, 1, 2], ignoreNumericLiteralTypes: true }],
  // The default joins declarations, & `eslint/sort-vars` then wants them in alphabetical order.
  "eslint/one-var": ["error", "never"],
  // The formatter, oxfmt, sorts the statements.
  "eslint/sort-imports": ["error", { ignoreDeclarationSort: true }],
  // A type import adds no dependency when the code runs.
  "import/max-dependencies": ["error", { ignoreTypeImports: true }],
  "import/no-unassigned-import": [
    "error",
    // Each of these does its work on import & has no export to assign. The Node version guard must be
    // an import, since those run before any other code in the file.
    {
      allow: [
        "**/*.css",
        "**/require-pinned-node*",
        "#lib/stores/theme.svelte.js",
        "@testing-library/jest-dom/vitest",
      ],
    },
  ],
  // Svelte's `flushSync` isn't blocking I/O.
  "node/no-sync": ["error", { ignores: ["flushSync"] }],
  // A callback doesn't choose the type of a parameter that TypeScript infers for it.
  "typescript/prefer-readonly-parameter-types": ["error", { allow, ignoreInferredTypes: true }],
  // The default lets `string | undefined` be added to a string, which puts "undefined" in the text.
  "typescript/restrict-plus-operands": ["error", { allowNullish: false }],
  // A needless `default` would hide the next union member.
  "typescript/switch-exhaustiveness-check": [
    "error",
    { allowDefaultCaseForExhaustiveSwitch: false },
  ],
  // TypeScript rejects a call that omits a required `T | undefined` parameter.
  "unicorn/no-useless-undefined": ["error", { checkArguments: false }],
};

// `restriction` rules, which no category turns on. Oxlint says not to enable that category as a
// whole, so each rule here needs its own strong case.
const restriction: Rules = {
  // App & relay code logs on purpose or not at all.
  "eslint/no-console": "error",
  // A parameter keeps the value its caller passed.
  "eslint/no-param-reassign": "error",
  // Node's ESM loader needs file extensions; package imports don't take them.
  "import/extensions": ["error", "always", { ignorePackages: true }],
  // Modules in a cycle can read an export before it has a value.
  "import/no-cycle": "error",
  // This also guards the layers under `src/lib/`; see `forbidLayers` below.
  "no-restricted-imports": ["error", { paths: [iconPackageRoot] }],
  // `any` turns off type checking for everything it touches.
  "typescript/no-explicit-any": "error",
  // `!` hides a missing value until it fails when the code runs.
  "typescript/no-non-null-assertion": "error",
  // A disable comment has to name its rules.
  "unicorn/no-abusive-eslint-disable": "error",
};

// `nursery` rules, which no category turns on.
const nursery: Rules = {
  "no-useless-assignment": "error",
  "typescript/no-unnecessary-condition": "error",
  "typescript/prefer-optional-chain": "error",
};

// Sorting that oxfmt doesn't do. oxfmt sorts import statements, not the names inside them.
const sorting: Rules = {
  "perfectionist/sort-enums": "error",
  "perfectionist/sort-exports": "error",
  "perfectionist/sort-interfaces": "error",
  "perfectionist/sort-intersection-types": "error",
  "perfectionist/sort-named-exports": "error",
  "perfectionist/sort-object-types": "error",
  "perfectionist/sort-union-types": "error",
};

// Conflicts among the Vitest rules. The Vitest override below holds the one preference.
const vitestConflicts: Rules = {
  // `vitest/prefer-importing-vitest-globals`.
  "vitest/no-importing-vitest-globals": "off",
  // `vitest/prefer-called-times` states every count the same way.
  "vitest/prefer-called-once": "off",
  // `vitest/prefer-strict-boolean-matchers` & the `toBe(false)` it keeps.
  "vitest/prefer-to-be-falsy": "off",
  // Same.
  "vitest/prefer-to-be-truthy": "off",
};

/**
 * Stops a folder from importing the `src/lib/` layers above it. An override's options replace the
 * base rule's, so the icon restriction is repeated here.
 */
const forbidLayers = (layers: readonly string[], message: string): Rules => ({
  "no-restricted-imports": [
    "error",
    {
      paths: [iconPackageRoot],
      patterns: [{ message, regex: String.raw`^(#lib/|(?:\.\./)+)(${layers.join("|")})/` }],
    },
  ],
});

const svelteRules: Rules = Object.fromEntries(
  svelte.configs.recommended.flatMap(({ rules }) => Object.entries(rules ?? {})),
);

// Unit tests, browser tests, & the helpers that both share.
const testFiles = [
  "**/*.test.ts",
  "relay/test-runtime.ts",
  "src/lib/test-utils/**/*.ts",
  "tests/**/*.ts",
];

// `.svelte.ts` files run in the browser, but every file gets Node's globals from `env` below.
const nodeOnlyGlobals = Object.keys(globals.node).filter((name) => !(name in globals.browser));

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
    // Throwaway mockup generators kept beside a design package for reference, not app code.
    "docs/design/*/generator/",
  ],
  jsPlugins: ["eslint-plugin-perfectionist", "eslint-plugin-playwright"],
  options: {
    // `eslint-disable` comments are for ESLint, which reports its own unused ones.
    reportUnusedDisableDirectives: "error",
    respectEslintDisableDirectives: false,
    typeAware: true,
  },
  overrides: [
    {
      // These files have no template, so Oxlint can run the Svelte plugin on them.
      files: ["**/*.svelte.{js,ts}"],
      jsPlugins: ["eslint-plugin-svelte"],
      rules: {
        ...svelteRules,
        "eslint/no-restricted-globals": ["error", ...nodeOnlyGlobals],
        // It can't see that `localizedHref()` returns a resolved path.
        "svelte/no-navigation-without-resolve": "off",
      },
    },
    {
      // SvelteKit requires a leading `_` on any extra export from a route file.
      files: ["src/routes/**/+*.ts"],
      rules: { "eslint/no-underscore-dangle": "off" },
    },
    {
      // Tests build fixtures by asserting: a partial object as a full type, or a literal as a
      // branded ID. A wrong assertion there fails the test, not a player.
      files: [...testFiles, "src/vitest-cloudflare-workers.ts", "src/vitest-setup.ts"],
      rules: { "typescript/no-unsafe-type-assertion": "off" },
    },
    {
      // A test states its inputs & expected values in place, so naming each number would hide them.
      // It also edits its own fixtures, so marking what each helper changes would only add noise.
      files: [...testFiles, "pipeline/src/test-helpers.ts"],
      rules: { "no-magic-numbers": "off", "typescript/prefer-readonly-parameter-types": "off" },
    },
    {
      // Vitest rules apply to unit tests only; Playwright specs under tests/ use a different API.
      files: ["**/*.test.ts"],
      plugins: ["vitest"],
      rules: {
        ...vitestConflicts,
        // `vitest/require-hook` wants setup in a hook, so these two stay allowed. `beforeAll` &
        // `afterAll` let tests share state.
        "vitest/no-hooks": ["error", { allow: ["beforeEach", "afterEach"] }],
        // A preference: typed, synchronous assertions can't silently skip.
        "vitest/prefer-expect-assertions": "off",
        // `vitest/prefer-describe-function-title` passes the function itself as the title.
        "vitest/valid-title": ["error", { ignoreTypeOfDescribeName: true }],
      },
    },
    {
      // A test file follows the file it covers, so its length & imports have no limit. Its functions
      // can be longer, because setup & teardown take up room in a `describe` block, which counts as a
      // function.
      files: ["**/*.test.ts", "src/vitest-setup-client-state.ts", "tests/**"],
      rules: {
        "eslint/max-lines": "off",
        "eslint/max-lines-per-function": ["error", { max: 150 }],
        "import/max-dependencies": "off",
      },
    },
    {
      // Tables of data, with no logic to split.
      files: ["pipeline/src/overrides/{item-variants,sources}.ts"],
      rules: { "eslint/max-lines": "off" },
    },
    {
      // `getItemOverrides` is a table, too. It's a function only because its entries need a price.
      files: ["pipeline/src/overrides/sources.ts"],
      rules: { "eslint/max-lines-per-function": "off" },
    },
    {
      // Each of these brings many modules together, so moving its imports would only hide them. A
      // Svelte page is mostly a list of the components it uses.
      files: [
        "**/*.svelte",
        "pipeline/src/assemble/{extract,sources}.ts",
        "src/lib/components/icon/icon-maps.ts",
        "src/lib/engine/categories.ts",
        "vite.config.ts",
      ],
      rules: { "import/max-dependencies": "off" },
    },
    {
      // A preference: everything in `createProgressShell` reads or sets the same few private runes, so
      // splitting it would mean passing getters & setters between the pieces.
      files: ["src/lib/stores/progress-shell.svelte.ts"],
      rules: { "eslint/max-lines-per-function": "off", "eslint/max-statements": "off" },
    },
    {
      // Playwright rules (eslint-plugin-playwright, loaded as an oxlint JS plugin) cover the browser
      // suites. Sleeps are never allowed; raw CSS & XPath locators are, only where a role or label
      // can't express the query.
      files: ["tests/**/*.spec.ts", "tests/accessibility/support/**/*.ts", "tests/pwa/**/*.ts"],
      rules: { "playwright/no-raw-locators": "error", "playwright/no-wait-for-timeout": "error" },
    },
    {
      // Playwright's semantic locators can't reach what these files measure: document metadata (seo)
      // and layout boxes on data-* hooks (geometry), which have no role or name.
      files: [
        "tests/accessibility/geometry.spec.ts",
        "tests/accessibility/seo.spec.ts",
        "tests/accessibility/support/geometry.ts",
      ],
      rules: { "playwright/no-raw-locators": "off" },
    },
    {
      // A Playwright page runs one action at a time, so awaits that drive it can't run in parallel.
      files: ["tests/**/*.spec.ts", "tests/pwa/**/*.ts"],
      rules: { "no-await-in-loop": "off" },
    },
    {
      // A `nursery` rule. TypeScript reports undefined names itself, so only untyped files need it.
      files: ["**/*.{js,cjs,mjs}"],
      rules: { "no-undef": "error" },
    },
    {
      files: [
        // Tests feed in bad input, saved progress, & stand-ins for browser & Node APIs, which all
        // contain `null`.
        "**/*.test.ts",
        "src/lib/test-utils/**",
        "src/vitest-setup.ts",
        // Stored progress & saved farm details contain `null`, and the sync log's schema requires it.
        "src/lib/engine/{save-identity,sync-apply}.ts",
        "src/lib/engine/sync-apply/{compare,decisions,household}.ts",
        "src/lib/stores/progress-{default-state,import-write,shell.svelte,storage,writer}.ts",
        "src/lib/stores/progress-import-write/farms.ts",
        "src/lib/stores/progress-repository/*.ts",
        "src/lib/stores/progress-storage/{farm-switch-backup,migrations,schemas,serialize}.ts",
        "src/lib/stores/user-state.svelte.ts",
        "src/lib/sync/{diagnostics.svelte,read-save}.ts",
        // These wrap Bits UI, which gives `ref` a default, and Svelte throws when such a prop is
        // bound to `undefined`.
        "src/lib/components/ui/**",
        // Wuchale's file system, runtime, & AI options take `null` for “none”.
        "scripts/{check-wuchale-catalogs,compile-wuchale,vite-wuchale}.ts",
        "wuchale.config.ts",
      ],
      rules: { "unicorn/no-null": "off" },
    },
    {
      // Command-line tools print to the console, & the feedback API logs its errors there.
      files: ["pipeline/**/*.ts", "scripts/**/*.ts", "src/routes/api/feedback/*.ts"],
      rules: { "no-console": "off" },
    },
    {
      // Node programs: tools, tests, & build steps. They need Node's modules, and a program that runs
      // once has nothing for blocking I/O to hold up. The app & relay code can't use these APIs.
      files: [
        "*.config{,.vitest}.{js,ts}",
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
      rules: { "import/no-nodejs-modules": "off", "node/no-sync": "off" },
    },
    {
      // No type-aware rule runs in these files, so nothing conflicts with this one.
      files: ["**/*.svelte"],
      rules: { "eslint/require-await": "error" },
    },
    {
      // The engine is pure domain logic: it must not reach up into stores, progress facades,
      // components, or messages, even for types. Shared domain types live in `src/lib/types/`.
      files: ["src/lib/engine/**/*.ts"],
      rules: forbidLayers(
        ["stores", "progress", "components", "i18n"],
        "The engine is pure domain logic; move shared types to src/lib/types/ and keep side effects and message lookups at store or component boundaries.",
      ),
    },
    {
      // Sync uses the progress facades; its transport & protocol modules do not import stores.
      files: ["src/lib/sync/**/*.ts"],
      rules: forbidLayers(
        ["stores"],
        "Sync consumes the narrow progress facades; keep direct store access in the progress layer.",
      ),
    },
    {
      // `utils/` holds low-level helpers that every layer may import, so it must not reach up into
      // the layers built on it, even for types.
      files: ["src/lib/utils/**/*.ts"],
      rules: forbidLayers(
        [
          "components",
          "stores",
          "progress",
          "controllers",
          "effects",
          "sources",
          "pwa",
          "presentation",
        ],
        "utils/ is for low-level helpers; code that needs components, stores, controllers, effects, sources, PWA, or presentation modules belongs in that layer instead.",
      ),
    },
  ],
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "node"],
  rules: {
    ...conflicts,
    ...preferences,
    ...withOptions,
    ...restriction,
    ...nursery,
    ...sorting,
  },
});
