import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { acquisitionFiles } from "./lib/wuchale-source-files.js";
import { skipsFsModuleCache, sourceMatcher } from "./vitest-svelte-css-cache.js";

const styled = '<script lang="ts"></script>\n<p>Hi</p>\n<style>\n  p { margin: 0; }\n</style>\n';

describe("the fs module cache & Svelte CSS", () => {
  it("skips a styled component, whose CSS module needs its in-process compile", () => {
    expect(skipsFsModuleCache({ id: "/src/card.svelte", sourceCode: styled })).toBe(true);
  });

  it("caches a component without a style block", () => {
    expect(skipsFsModuleCache({ id: "/src/card.svelte", sourceCode: "<p>Hi</p>" })).toBe(false);
  });

  it.each(["/src/card.svelte?svelte&type=style&lang.css", "/src/store.svelte.ts", "/src/a.ts"])(
    "caches %s",
    (id) => {
      expect(skipsFsModuleCache({ id, sourceCode: styled })).toBe(false);
    },
  );
});

describe("the fs module cache & message catalogs", () => {
  const isAcquisitionSource = sourceMatcher(acquisitionFiles);

  it.each([
    "src/lib/sources/source-names.ts",
    "src/lib/sources/source-segments/labels.ts",
    "src/lib/sources/source-segments/source-formatters.ts",
  ])("skips %s, whose message numbers change with its catalog", (file) => {
    expect(isAcquisitionSource(resolve(file))).toBe(true);
  });

  it("caches a module no catalog reads", () => {
    expect(isAcquisitionSource(resolve("src/lib/sources/segment-lookups.ts"))).toBe(false);
  });

  it("matches a path with glob characters other than * literally", () => {
    const isRoute = sourceMatcher(["src/routes/(category)/mines/+page.ts"]);

    expect(isRoute(resolve("src/routes/(category)/mines/+page.ts"))).toBe(true);
  });
});
