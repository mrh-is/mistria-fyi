import type { Runtime } from "wuchale/runtime";

import { createCatalogRuntime } from "./catalog-runtime.js";
import { loadCatalog } from "./catalogs/.wuchale/shared.proxy.js";
import { getLocale } from "./locale-runtime.js";

const sharedUi = createCatalogRuntime("shared UI", (locale) => loadCatalog(0, locale));

/** Loading a target locale during navigation does not change the current page's runtime. */
const loadSharedUi = sharedUi.load;

const readSharedRuntime = (locale = getLocale()): Runtime => sharedUi.read(locale);

export { loadSharedUi, readSharedRuntime };
