import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { Hub, getConfig } from "wuchale";
import type { Config } from "wuchale";

import { checkCatalogs } from "./check-wuchale-catalogs.js";

const prepareUiMessageCatalog = async (root: string) => {
  const base = await getConfig(fileURLToPath(new URL("../wuchale.config.ts", import.meta.url)));
  const config: Config = {
    ...base,
    adapters: { "shared-script": base.adapters["shared-script"] },
    ai: null,
    dev: "add",
    locales: ["en", "es"],
  };
  const sourceDirectory = join(root, "src/routes/data");
  const catalogs = join(root, config.localesDir);
  await mkdir(sourceDirectory, { recursive: true });
  await mkdir(catalogs, { recursive: true });
  await writeFile(join(catalogs, "shared-script.loader.ts"), "export {};\n");
  return { catalogs, config, sourceDirectory };
};

const transformBackupMessage = async (config: Config, root: string, sourceDirectory: string) => {
  const hub = await Hub.create("dev", config, root);
  const source = join(sourceDirectory, "backup-messages.ts");
  const code = 'export function label() { return "Download a backup"; }\n';
  await writeFile(source, code);
  const result = await hub.transform(code, source);
  return result;
};

const prepareComponentCatalog = async (root: string) => {
  const base = await getConfig(fileURLToPath(new URL("../wuchale.config.ts", import.meta.url)));
  const config: Config = {
    ...base,
    adapters: { shared: base.adapters.shared },
    ai: null,
    locales: ["en", "es"],
  };
  const components = join(root, "src/lib/components");
  const catalog = join(root, config.localesDir, "shared.json");
  const source = join(components, "new-feature.svelte");
  await mkdir(components, { recursive: true });
  await mkdir(join(root, config.localesDir), { recursive: true });
  await writeFile(join(root, config.localesDir, "shared.loader.ts"), "export {};\n");
  await writeFile(source, "<button>Open your notebook</button>\n");
  return { catalog, config, source };
};

const translateNotebookMessage = async (initial: string, catalog: string) => {
  const rows = JSON.parse(initial) as { translations: Record<string, string> }[];
  rows[0].translations.es = "Abre tu cuaderno";
  const translated = `${JSON.stringify(rows, undefined, 2)}\n`;
  await writeFile(catalog, translated);
  return translated;
};

const verifyBuildLeavesTranslatedCatalogUntouched = async ({
  source,
  config,
  root,
  catalog,
  translated,
}: {
  catalog: string;
  config: Config;
  root: string;
  source: string;
  translated: string;
}) => {
  await writeFile(source, "<button>Close your notebook</button>\n");
  await Hub.create("build", config, root);

  await expect(readFile(catalog, "utf8")).resolves.toBe(translated);
  await expect(checkCatalogs(config, root)).resolves.toContain(
    "Extraction has pending changes: shared",
  );
};
const verifyChangedMessageRequiresTranslation = async ({
  extract,
  config,
  root,
  catalog,
}: {
  catalog: string;
  config: Config;
  extract: () => Promise<void>;
  root: string;
}) => {
  await extract();

  await expect(checkCatalogs(config, root)).resolves.toContain(
    "Missing or incomplete es translation: Close your notebook",
  );
  await expect(readFile(catalog, "utf8")).resolves.not.toContain("Abre tu cuaderno");
};
const extractNewComponentWithoutTranslation = async (
  config: Config,
  root: string,
  catalog: string,
) => {
  const extract = async () => {
    const hub = await Hub.create("cli", config, root);
    await hub.directVisit(true, false, false);
  };
  await extract();
  const initial = await readFile(catalog, "utf8");

  expect(initial).toContain("Open your notebook");
  await expect(checkCatalogs(config, root)).resolves.toContain(
    "Missing or incomplete es translation: Open your notebook",
  );

  return { extract, initial };
};

describe("the Wuchale catalog check", () => {
  it("extracts a new UI message helper during development without registration", async () => {
    const root = await mkdtemp(join(tmpdir(), "mistria-catalogs-"));
    try {
      const { config, sourceDirectory, catalogs } = await prepareUiMessageCatalog(root);
      const result = await transformBackupMessage(config, root, sourceDirectory);

      expect(result.code).toContain("shared-script.loader.ts");
      await expect(readFile(join(catalogs, "shared.json"), "utf8")).resolves.toContain(
        "Download a backup",
      );
      await expect(checkCatalogs(config, root)).resolves.toContain(
        "Missing or incomplete es translation: Download a backup",
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("discovers new components and requires translations again when their English changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "mistria-catalogs-"));
    try {
      const { config, catalog, source } = await prepareComponentCatalog(root);
      const { extract, initial } = await extractNewComponentWithoutTranslation(
        config,
        root,
        catalog,
      );

      const translated = await translateNotebookMessage(initial, catalog);

      await expect(checkCatalogs(config, root)).resolves.toStrictEqual([]);

      await verifyBuildLeavesTranslatedCatalogUntouched({
        catalog,
        config,
        root,
        source,
        translated,
      });
      await verifyChangedMessageRequiresTranslation({ catalog, config, extract, root });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
