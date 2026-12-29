import type { Runtime } from "wuchale/runtime";

import { createCatalogRuntime } from "./catalog-runtime.js";
import { loadCatalog } from "./catalogs/.wuchale/acquisition.proxy.js";
import { getLocale } from "./locale-runtime.js";

const acquisition = createCatalogRuntime("acquisition and variants", (locale) =>
  loadCatalog(0, locale),
);

const hasAcquisitionUi = acquisition.has;
const loadAcquisitionUi = acquisition.load;
const readAcquisitionRuntime = (locale = getLocale()): Runtime => acquisition.read(locale);

export { hasAcquisitionUi, loadAcquisitionUi, readAcquisitionRuntime };
