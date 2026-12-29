import toRuntime from "wuchale/runtime";
import type { CatalogModule, Runtime } from "wuchale/runtime";

import { getLocale } from "../locale-runtime.js";

const getRuntime = (catalogs: Readonly<Record<string, CatalogModule>>): Runtime => {
  const locale = getLocale();
  return toRuntime(catalogs[locale], locale);
};

const getRuntimeRx = (catalogs: Readonly<Record<string, CatalogModule>>): Runtime =>
  getRuntime(catalogs);

export { getRuntime, getRuntimeRx };
