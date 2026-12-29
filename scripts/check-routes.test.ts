import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkRoutes, isWorkerFirst, matchesRoute, servedPath } from "./check-routes.js";

describe("matchesRoute", () => {
  it("matches exact paths", () => {
    expect(matchesRoute("/robots.txt", "/robots.txt")).toBe(true);
    expect(matchesRoute("/robots.txt", "/robots.txt.bak")).toBe(false);
  });

  it("lets a splat span nested directories", () => {
    expect(matchesRoute("/sprites/*", "/sprites/spr_ui_item_zzz.webp")).toBe(true);
    expect(matchesRoute("/sprites/*", "/sprites/nested/deep.webp")).toBe(true);
    expect(matchesRoute("/sprites/*", "/sprite/x.webp")).toBe(false);
  });

  it("treats regex metacharacters in patterns literally", () => {
    expect(matchesRoute("/_app/version.json", "/_app/versionXjson")).toBe(false);
  });
});

describe("isWorkerFirst", () => {
  it("sends only matching paths to the Worker", () => {
    expect(isWorkerFirst(["/api/*"], "/api/feedback")).toBe(true);
    expect(isWorkerFirst(["/api/*"], "/en/almanac")).toBe(false);
  });

  it("lets an exception win over a matching pattern", () => {
    expect(isWorkerFirst(["/*", "!/fonts/*"], "/fonts/a.woff2")).toBe(false);
    expect(isWorkerFirst(["/*", "!/fonts/*"], "/en")).toBe(true);
  });

  it("reads a boolean as every path or none", () => {
    expect(isWorkerFirst(true, "/robots.txt")).toBe(true);
    expect(isWorkerFirst(false, "/api/feedback")).toBe(false);
  });
});

describe("checkRoutes", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "check-routes-"));
    await mkdir(path.join(dir, "assets", "en"), { recursive: true });
    for (const file of ["404.html", "_headers", "_redirects", "robots.txt", "en/data.html"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- five tiny fixture files
      await writeFile(path.join(dir, "assets", file), "");
    }
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const writeConfig = async (assets?: object) => {
    await writeFile(path.join(dir, "worker.config.json"), JSON.stringify({ assets }));
  };

  it("passes when only the API runs the Worker, ignoring Cloudflare's own files", async () => {
    await writeConfig({ notFoundHandling: "404-page", runWorkerFirst: ["/api/*"] });

    await expect(checkRoutes(dir)).resolves.toStrictEqual({
      assetCount: 2,
      notFoundHandling: "404-page",
      workerFirstAssets: [],
    });
  });

  it("reports a page by its served path's match", async () => {
    await writeConfig({ notFoundHandling: "404-page", runWorkerFirst: ["/en/data"] });

    await expect(checkRoutes(dir)).resolves.toMatchObject({ workerFirstAssets: ["/en/data.html"] });
  });

  it("reports every asset when the Worker runs first everywhere", async () => {
    await writeConfig({ runWorkerFirst: true });

    await expect(checkRoutes(dir)).resolves.toMatchObject({
      notFoundHandling: undefined,
      workerFirstAssets: ["/en/data.html", "/robots.txt"],
    });
  });

  it("reads a config without asset settings as serving every asset directly", async () => {
    await writeConfig();

    await expect(checkRoutes(dir)).resolves.toMatchObject({
      notFoundHandling: undefined,
      workerFirstAssets: [],
    });
  });
});

describe("servedPath", () => {
  it("serves .html files at their extensionless path", () => {
    expect(servedPath("/en/data.html")).toBe("/en/data");
    expect(servedPath("/guide/index.html")).toBe("/guide");
    expect(servedPath("/robots.txt")).toBe("/robots.txt");
  });
});
