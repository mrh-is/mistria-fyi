import { posix, resolve } from "node:path";

import { normalizePath } from "vite";
import type { Plugin } from "vite";
import type { CacheKeyIdGeneratorContext } from "vitest/node";

import { uiMessageHelperGlob } from "./lib/wuchale-source-files.js";

/**
 * Whether Vitest's fs module cache must skip a module: a Svelte component with a `<style>` block.
 *
 * vite-plugin-svelte serves a component's `?svelte&type=style&lang.css` module from the CSS it
 * recorded in plugin metadata while compiling the component in the same server. The fs module cache
 * stores the compiled JavaScript but not that metadata, so a component read from the cache never
 * compiles, and when its CSS module isn't cached too, Vite loads the raw `.svelte` source as CSS
 * and Tailwind fails with `CssSyntaxError: Invalid declaration` (#727). A failed load is never
 * cached, so the mismatch then recurs on every run until the cache is cleared.
 */
const skipsFsModuleCache = ({
  id,
  sourceCode,
}: Pick<CacheKeyIdGeneratorContext, "id" | "sourceCode">): boolean =>
  id.endsWith(".svelte") && sourceCode.includes("<style");

/** Keeps transforms that depend on plugin state out of Vitest's fs module cache. */
const svelteCssCachePlugin = (wuchaleSources: readonly string[]): Plugin => {
  const catalogSources = new Set(wuchaleSources.map((file) => normalizePath(resolve(file))));
  const uiMessageHelpers = normalizePath(resolve(uiMessageHelperGlob));
  const appDirectory = `${normalizePath(resolve("src"))}/`;
  return {
    configureVitest({ defineCacheKeyGenerator }) {
      // A catalog edit can reorder Wuchale's numeric message indices in an unchanged source file.
      defineCacheKeyGenerator((context) =>
        skipsFsModuleCache(context) ||
        (context.id.startsWith(appDirectory) && context.id.endsWith(".svelte")) ||
        posix.matchesGlob(normalizePath(context.id), uiMessageHelpers) ||
        catalogSources.has(normalizePath(context.id))
          ? false
          : undefined,
      );
    },
    name: "mistria:svelte-css-cache",
  };
};

export { skipsFsModuleCache, svelteCssCachePlugin };
