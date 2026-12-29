import { createContext } from "svelte";
import toRuntime from "wuchale/runtime";
import type { CatalogModule, Runtime } from "wuchale/runtime";

import type { LocaleCode } from "#lib/types/locale.js";

import { loadCatalog } from "./catalogs/.wuchale/about.proxy.js";

const [readAboutRuntime, setAboutRuntime] = createContext<Runtime>();

const loadAboutCatalog = (locale: LocaleCode): Promise<CatalogModule> => loadCatalog(0, locale);

const provideAboutCatalog = (catalog: CatalogModule, locale: LocaleCode): void => {
  setAboutRuntime(toRuntime(catalog, locale));
};

export { loadAboutCatalog, provideAboutCatalog, readAboutRuntime };
