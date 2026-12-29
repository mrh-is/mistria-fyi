import toRuntime from "wuchale/runtime";
import type { CatalogModule, Runtime } from "wuchale/runtime";

import { getLocale } from "../locale-runtime.js";

export const getRuntime = (catalogs: Record<string, CatalogModule>): Runtime => {
  const locale = getLocale();
  return toRuntime(catalogs[locale], locale);
};

export const getRuntimeRx = (catalogs: Record<string, CatalogModule>): Runtime =>
  getRuntime(catalogs);
