import "#scripts/lib/require-pinned-node";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { Hub, getConfig } from "wuchale";
import type { Config, FS } from "wuchale";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Stateful } from "#lib/utils/mutable.js";

/**
 * Wuchale's check uses an in-memory extraction pass. These no-op writes mean CI never changes the
 * translator files, even when the source and catalogs disagree.
 */
const readOnlyFs: FS = {
  exists: async (file) => (await readOnlyFs.read(file)) !== null,
  mkdir: () => {},
  async read(file) {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        throw error;
      }
      return null;
    }
  },
  unlink: () => false,
  write: () => {},
};

const loadCatalogs = async (config: Stateful<Config>, root: string) =>
  Promise.all(
    Object.values(config.adapters).map(async (adapter) => {
      const sourceLocale = adapter.sourceLocale ?? config.locales[0];
      const storage = await adapter.storage({ ...config, fs: readOnlyFs, root, sourceLocale });
      return { items: await storage.load(), sourceLocale };
    }),
  );

type CatalogItem = Awaited<ReturnType<typeof loadCatalogs>>[number]["items"][number];

const itemErrors = (
  { references, translations }: DeepReadonly<CatalogItem>,
  sourceLocale: string,
  locales: readonly string[],
): string[] => {
  const source = translations.get(sourceLocale);
  const incomplete = locales.filter((locale) => {
    const value = translations.get(locale);
    const forms = Array.isArray(value) ? value : [value];
    return (
      Array.isArray(value) !== Array.isArray(source) ||
      forms.length === 0 ||
      forms.some((form) => typeof form !== "string" || !form.trim())
    );
  });
  return [
    ...(references.length === 0 ? [`Obsolete message: ${String(source)}`] : []),
    ...incomplete.map((locale) => `Missing or incomplete ${locale} translation: ${String(source)}`),
  ];
};

const checkCatalogs = async (config: Stateful<Config>, root: string): Promise<string[]> => {
  const catalogs = await loadCatalogs(config, root);
  const hub = await Hub.create("cli", { ...config, ai: null }, root, [], 0, readOnlyFs);
  const result = await hub.check(true);
  return [
    ...catalogs.flatMap(({ items, sourceLocale }) =>
      items.length === 0
        ? ["Catalog is empty"]
        : items.flatMap((item) => itemErrors(item, sourceLocale, config.locales)),
    ),
    ...result.syncs.map((adapter) => `Extraction has pending changes: ${adapter}`),
    ...result.errors.map(
      ({ locale, source }) => `Invalid ${locale} translation structure: ${String(source)}`,
    ),
  ];
};

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const configPath = path.resolve(process.argv[2] ?? "wuchale.config.ts");
  const config = await getConfig(configPath);
  const errors = await checkCatalogs(config, path.dirname(configPath));
  if (errors.length > 0) {
    process.stderr.write(`${errors.join("\n")}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      "Extraction is current and every supported locale has a complete catalog.\n",
    );
  }
}

export { checkCatalogs };
