import postcssHtml from "postcss-html";

// Drift prevention for scoped CSS, not a style guide: these rules only keep colors, type sizes,
// shadows, and radii on the design tokens in src/app.css. See docs/styling.md.
/** @type {import("stylelint").Config} */
const config = {
  ignoreFiles: [
    // Where the tokens are defined, so it's the one place literals belong.
    "src/app.css",
    // Sonner.svelte styles a third-party toast with literals. The ui/ components were forked from shadcn-svelte (see https://github.com/mrh-is/mistria-fyi/blob/fe6cf301719fb3e85cbcc43312c6a08a101538ac/docs/decisions/2026-10-20-own-ui-components.md).
    "src/lib/components/ui/**",
  ],
  // Stylelint can't parse a `.svelte` file on its own.
  overrides: [{ customSyntax: postcssHtml, files: ["**/*.svelte"] }],
  // Every disable comment must say why (`-- reason`), name its rules, and still be needed.
  reportDescriptionlessDisables: true,
  reportInvalidScopeDisables: true,
  reportNeedlessDisables: true,
  rules: {
    "color-named": "never",
    "color-no-hex": true,
    "declaration-property-unit-disallowed-list": {
      "/^border(-.+)?-radius$/": ["px", "rem"],
      "box-shadow": ["px", "rem"],
      "font-size": ["px", "rem"],
    },
    "function-disallowed-list": [
      "color",
      "hsl",
      "hsla",
      "hwb",
      "lab",
      "lch",
      "oklab",
      "oklch",
      "rgb",
      "rgba",
    ],
  },
};

export default config;
