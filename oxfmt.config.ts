import { defineConfig } from "oxfmt";

export default defineConfig({
  ignorePatterns: [
    // The scripts that generate these files choose the format, so a new run would undo oxfmt's.
    "src/lib/data/tracker-data.json",
    "src/lib/i18n/catalogs/*.json",
    "src/lib/fonts/locale-fonts-*.css",
    // An archived mockup. The scripts in `generator/` need its data to stay on one line.
    "docs/design/field-guide/round-ten.html",
  ],
  // Wrap Markdown at the same width as code. The default leaves each paragraph as it was written, so
  // the docs would mix wrapped & unwrapped text.
  proseWrap: "always",
  // Off by default. oxfmt leaves side-effect imports, such as `require-pinned-node`, where they are.
  sortImports: true,
  // Off by default. Tailwind 4 keeps its theme in CSS, so the sorter needs the stylesheet.
  sortTailwindcss: { stylesheet: "./src/app.css" },
  // Off by default: without it, `oxfmt --check` skips `.svelte` files silently.
  svelte: true,
});
