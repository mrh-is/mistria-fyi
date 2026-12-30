import { readFile } from "node:fs/promises";
import path from "node:path";

import { normalizePath } from "vite";
import type { Plugin } from "vite";
import { Hub, generatedDir, getConfig } from "wuchale";
import type { FS } from "wuchale";
import { toViteError, trimViteQueries, wuchale } from "wuchale/vite";

import { hasText } from "#lib/utils/has-text.ts";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

const viteQueryParams = new Set(["v", "t", "sentry-auto-wrap", "tsr-split"]);
const routeCatalogsModule = "virtual:mistria-route-catalogs";
const routeCatalogPrefix = `${routeCatalogsModule}/`;

type WuchaleConfig = Awaited<ReturnType<typeof getConfig>>;

/** What the plugins learn from Wuchale's config. */
interface CatalogState {
  readonly config: Stateful<WuchaleConfig>;
  /** The folder Wuchale writes its compiled catalogs to. */
  readonly generated: string;
  readonly routeFiles: ReadonlySet<string>;
}

const loadState = async (configPath: string): Promise<CatalogState> => {
  const config = await getConfig(configPath);
  const invalid = config.locales.find((locale) => !/^[A-Za-z0-9-]+$/u.test(locale));
  if (invalid !== undefined) {
    throw new Error(`Invalid locale for Vite: ${invalid}`);
  }
  // Wuchale starts the configured group IDs at 1. Group zero duplicates every route message.
  const groups = "route" in config.adapters ? config.adapters.route.loading.group : [];
  const routeFiles = new Set(
    groups.flatMap((_value, index) =>
      config.locales.map((locale) => `route.${index + 1}.${locale}.compiled.js`),
    ),
  );
  const generated = path.resolve(path.dirname(configPath), config.localesDir, generatedDir);
  return { config, generated, routeFiles };
};

/** Wuchale's config, which the first plugin's config hook loads before any other hook reads it. */
interface StateHolder {
  readonly current: CatalogState;
  readonly load: () => Promise<void>;
}

const holdState = (configPath: string): StateHolder => {
  let state: CatalogState | undefined;
  return {
    get current() {
      if (!state) {
        throw new Error("Wuchale's config wasn't loaded before the first hook that needs it.");
      }
      return state;
    },
    load: async () => {
      state = await loadState(configPath);
    },
  };
};

const routeCatalogs = (state: StateHolder): Plugin => ({
  async config() {
    await state.load();
  },
  load(id) {
    if (id !== `\0${routeCatalogsModule}`) {
      return;
    }
    // Only fixed strings, numeric IDs, and validated locale tags enter the generated source.
    const imports = [...state.current.routeFiles].map(
      (file) => `"${file}": () => import("${routeCatalogPrefix}${file}")`,
    );
    return `export default {${imports.join(",")}};`;
  },
  name: "mistria:route-catalogs",
  resolveId(id) {
    if (id === routeCatalogsModule) {
      return `\0${routeCatalogsModule}`;
    }
    if (!id.startsWith(routeCatalogPrefix)) {
      return;
    }
    const file = id.slice(routeCatalogPrefix.length);
    return state.current.routeFiles.has(file)
      ? normalizePath(path.join(state.current.generated, file))
      : undefined;
  },
});

const readIfPresent = async (file: string): Promise<null | string> => {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
    return null;
  }
};

/** Reads sources from disk, but keeps everything Wuchale writes in `modules`. */
const memoryFs = (modules: Mutable<Map<string, string>>, state: StateHolder): FS => {
  const fs: FS = {
    exists: async (file) => (await fs.read(file)) !== null,
    mkdir: () => {},
    async read(file) {
      // Mark this hub as its own owner without registering disk PID cleanup.
      if (file === path.join(state.current.generated, "dev.pid")) {
        return String(process.pid);
      }
      const staged = modules.get(file);
      return staged !== undefined || file.startsWith(state.current.generated + path.sep)
        ? (staged ?? null)
        : readIfPresent(file);
    },
    unlink: (file) => modules.delete(file),
    write(file, content) {
      modules.set(file, content);
    },
  };
  return fs;
};

/** Serves the modules that a snapshot's compilation left in memory. */
const snapshotModules = (modules: ReadonlyMap<string, string>): Plugin => ({
  configureVitest({ defineCacheKeyGenerator }) {
    // Vitest hashes files from disk, which can contain the dev server's older catalog.
    defineCacheKeyGenerator(({ id }) => (modules.has(path.normalize(id)) ? false : undefined));
  },
  load: {
    handler(id) {
      return modules.get(path.normalize(id));
    },
    order: "pre",
  },
  name: "mistria:wuchale-modules",
  resolveId(source, importer) {
    if (!path.isAbsolute(source) && (!hasText(importer) || !source.startsWith("."))) {
      return;
    }
    const file = hasText(importer)
      ? path.resolve(path.dirname(importer), source)
      : path.normalize(source);
    return modules.has(file) ? normalizePath(file) : undefined;
  },
});

/** Compiles the messages once, in memory, & transforms the sources that use them. */
const snapshotCompiler = (root: string, fs: Readonly<FS>, state: StateHolder): Plugin => {
  let mode: "build" | "dev";
  let compilation: Promise<Hub> | undefined;
  return {
    async buildStart() {
      // Client and SSR environments must share the same assigned indices and catalog modules.
      const config = { ...state.current.config, ai: null };
      compilation ??= Hub.create(mode, config, root, [], 0, fs, toViteError);
      await compilation;
    },
    config(_config, { mode: viteMode }) {
      // Match the upstream plugin so production builds keep source text for uncataloged messages.
      mode = viteMode === "build" ? "build" : "dev";
      const adapters = Object.values(state.current.config.adapters);
      const exclude = [...new Set(adapters.flatMap((adapter) => adapter.addImports))];
      return { optimizeDeps: { exclude } };
    },
    name: "mistria:wuchale-snapshot",
    transform: {
      async handler(code, id, options) {
        const hub = await compilation;
        if (!hub) {
          throw new Error("Wuchale's messages weren't compiled before the first transform.");
        }
        return hub.transform(code, trimViteQueries(id, viteQueryParams), options.ssr);
      },
      order: "pre",
    },
  };
};

const developmentPlugin = (configPath: string): Plugin => {
  const dev = wuchale({ configPath });
  return {
    ...dev,
    async handleHotUpdate(context) {
      await dev.handleHotUpdate(context);
    },
  };
};

export const wuchaleForVite = (configPath: string, snapshot: boolean): Plugin[] => {
  const state = holdState(configPath);
  const catalogs = routeCatalogs(state);
  if (!snapshot) {
    return [catalogs, developmentPlugin(configPath)];
  }
  const modules = new Map<string, string>();
  const fs = memoryFs(modules, state);
  return [
    catalogs,
    snapshotModules(modules),
    snapshotCompiler(path.dirname(configPath), fs, state),
  ];
};
