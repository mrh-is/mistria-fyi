import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type routeCatalogsModule from "virtual:mistria-route-catalogs";
import type { ViteDevServer } from "vite";
import { build, createServer } from "vite";
import { describe, expect, it } from "vitest";
import { Hub, getConfig } from "wuchale";

import { wuchaleForVite } from "./vite-wuchale.js";

const writeBuildCatalogFixtures = async (root: string) => {
  const configPath = path.join(root, "wuchale.config.mjs");
  const directory = path.join(root, "locales", ".wuchale");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "route.1.en.compiled.js"), "export const c = ['English'];");
  await writeFile(path.join(directory, "route.2.en.compiled.js"), "export const c = ['Extra'];");
  await writeFile(
    configPath,
    `export default {
        adapters: { route: { loading: { group: ["entry.js"] } } },
        locales: ["en", "ja"],
        localesDir: "locales",
      };`,
  );
  await writeFile(
    path.join(root, "entry.js"),
    'export { default } from "virtual:mistria-route-catalogs";',
  );

  const [routeCatalogs] = wuchaleForVite(configPath, false);
  return { directory, routeCatalogs };
};
const openCatalogFixtureServer = async (
  directory: string,
  routeCatalogs: ReturnType<typeof wuchaleForVite>[number],
  root: string,
) => {
  await writeFile(path.join(directory, "route.1.ja.compiled.js"), "export const c = ['Japanese'];");

  const server = await createServer({
    configFile: false,
    plugins: [routeCatalogs],
    root,
    server: { middlewareMode: true, watch: null, ws: false },
  });
  return server;
};

const expectBuiltRouteCatalogs = async (server: ViteDevServer) => {
  const { default: loaders } = (await server.ssrLoadModule("/entry.js")) as {
    default: typeof routeCatalogsModule;
  };

  expect(Object.keys(loaders)).toStrictEqual(["route.1.en.compiled.js", "route.1.ja.compiled.js"]);
  await expect(loaders["route.1.en.compiled.js"]?.()).resolves.toHaveProperty("c", ["English"]);
  await expect(loaders["route.1.ja.compiled.js"]?.()).resolves.toHaveProperty("c", ["Japanese"]);
};

describe("the Wuchale Vite plugin: build catalogs", () => {
  it("requires every configured route catalog at build time and ignores extra files", async () => {
    const root = await mkdtemp(path.resolve("node_modules/.wuchale-test-"));
    try {
      const { directory, routeCatalogs } = await writeBuildCatalogFixtures(root);

      await expect(
        build({
          build: { ssr: "entry.js", write: false },
          configFile: false,
          logLevel: "silent",
          plugins: [routeCatalogs],
          root,
        }),
      ).rejects.toThrow("route.1.ja.compiled.js");

      const server = await openCatalogFixtureServer(directory, routeCatalogs, root);
      try {
        await expectBuiltRouteCatalogs(server);
      } finally {
        await server.close();
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

const createCatalogWriter = (root: string) => {
  const configPath = path.join(root, "wuchale.config.mjs");
  const catalogPath = path.join(root, "messages.json");
  const compiledPath = path.join(root, "locales/.wuchale/app.0.en.compiled.js");
  const pidPath = path.join(root, "locales/.wuchale/dev.pid");
  const previousOwner = String(process.ppid);
  const messages = ["Welcome", ["one item", "many items"]];
  const writeCatalog = async (entries: readonly (string | string[])[]) => {
    await writeFile(catalogPath, JSON.stringify(entries));
  };
  return { compiledPath, configPath, messages, pidPath, previousOwner, writeCatalog };
};
const writeConcurrentCatalogFiles = async ({
  configPath,
  root,
  writeCatalog,
  messages,
}: {
  configPath: string;
  messages: (string | string[])[];
  root: string;
  writeCatalog: (entries: readonly (string | string[])[]) => Promise<void>;
}) => {
  await writeFile(
    configPath,
    `import { adapter } from "wuchale/adapter-vanilla";
       export default {
         ai: null,
         dev: "read",
         localesDir: "locales",
         adapters: {
           app: adapter({
             files: "entry.js",
             loading: { direct: true },
             storage: ({ fs, root }) => ({
               files: [root + "/messages.json"],
               key: "test",
               save() {},
               async load() {
                 return JSON.parse(await fs.read(this.files[0])).map((text) => ({
                   references: [{ file: "entry.js", refs: [null] }],
                   translations: new Map([["en", text]]),
                   attribs: {},
                   urlAdapters: [],
                 }));
               },
             }),
           }),
         },
       };`,
  );
  await writeFile(
    path.join(root, "entry.js"),
    `import plural from "./locales/plural.js";
       export const render = (count) => plural(count, ["one item", "many items"]);
       export const renderMissing = (count) => plural(count, ["one uncataloged item", "many uncataloged items"]);`,
  );
  await writeCatalog(messages);
};

const prepareCatalogWithAnotherOwner = async ({
  configPath,
  root,
  compiledPath,
  pidPath,
  previousOwner,
  writeCatalog,
  messages,
}: {
  compiledPath: string;
  configPath: string;
  messages: (string | string[])[];
  pidPath: string;
  previousOwner: string;
  root: string;
  writeCatalog: (entries: readonly (string | string[])[]) => Promise<void>;
}) => {
  await Hub.create("build", await getConfig(configPath), root);
  const previousCatalog = await readFile(compiledPath, "utf8");

  expect(previousCatalog).toContain('"Welcome"');

  await writeFile(pidPath, previousOwner);
  await writeCatalog(messages.toReversed());
  return previousCatalog;
};
const verifyConcurrentCatalogRendering = async ({
  server,
  compiledPath,
  previousCatalog,
  pidPath,
  previousOwner,
}: {
  compiledPath: string;
  pidPath: string;
  previousCatalog: string;
  previousOwner: string;
  server: ViteDevServer;
}) => {
  const { render } = (await server.ssrLoadModule("/entry.js")) as {
    render: (count: number) => string;
  };

  expect(render(1)).toBe("one item");
  expect(render(2)).toBe("many items");
  await expect(readFile(compiledPath, "utf8")).resolves.toBe(previousCatalog);
  await expect(readFile(pidPath, "utf8")).resolves.toBe(previousOwner);
};

const buildConcurrentCatalogFixture = async (configPath: string, root: string) => {
  await build({
    build: { ssr: "entry.js" },
    configFile: false,
    logLevel: "silent",
    plugins: wuchaleForVite(configPath, true),
    root,
  });
  const built = await readFile(path.join(root, "dist", "entry.js"), "utf8");

  return built;
};

const renderConcurrentCatalogFixture = async ({
  compiledPath,
  configPath,
  pidPath,
  previousCatalog,
  previousOwner,
  root,
}: {
  compiledPath: string;
  configPath: string;
  pidPath: string;
  previousCatalog: string;
  previousOwner: string;
  root: string;
}): Promise<void> => {
  const server = await createServer({
    configFile: false,
    plugins: wuchaleForVite(configPath, true),
    root,
    server: { middlewareMode: true, watch: null, ws: false },
  });
  try {
    await verifyConcurrentCatalogRendering({
      compiledPath,
      pidPath,
      previousCatalog,
      previousOwner,
      server,
    });
  } finally {
    await server.close();
  }
};

describe("the Wuchale Vite plugin: development transforms", () => {
  it("transforms messages against the current catalog while another process owns the disk catalog", async () => {
    const root = await mkdtemp(path.resolve("node_modules/.wuchale-test-"));
    const { configPath, compiledPath, pidPath, previousOwner, messages, writeCatalog } =
      createCatalogWriter(root);

    try {
      await writeConcurrentCatalogFiles({ configPath, messages, root, writeCatalog });
      const previousCatalog = await prepareCatalogWithAnotherOwner({
        compiledPath,
        configPath,
        messages,
        pidPath,
        previousOwner,
        root,
        writeCatalog,
      });

      await renderConcurrentCatalogFixture({
        compiledPath,
        configPath,
        pidPath,
        previousCatalog,
        previousOwner,
        root,
      });
      const built = await buildConcurrentCatalogFixture(configPath, root);

      expect(built).toContain("many uncataloged items");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
