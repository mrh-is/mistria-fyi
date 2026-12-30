/**
 * Theme constants shared by the theme store and its tests. `src/app.html` and
 * `static/manifest.json` can't import them, so `theme.static-files.test.ts` checks that their copies
 * match.
 */

/** `localStorage` key for the theme preference, also read by the pre-paint script in `app.html`. */
const THEME_STORAGE_KEY = "mistria-fyi:theme";

/** Mobile browser chrome colors: each theme's `--color-paper` in `app.css`. */
const THEME_COLORS = {
  dark: "#182c40",
  light: "#f2f4f3",
} as const;

export { THEME_COLORS, THEME_STORAGE_KEY };
