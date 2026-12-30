import type { Runtime } from "wuchale/runtime";

import { createCatalogRuntime } from "./catalog-runtime.js";
import { loadCatalog } from "./catalogs/.wuchale/metadata.proxy.js";
import { getLocale } from "./locale-runtime.js";

const metadataUi = createCatalogRuntime("page metadata", (locale) => loadCatalog(0, locale));

const loadMetadataUi = metadataUi.load;
const readMetadataRuntime = (locale = getLocale()): Runtime => metadataUi.read(locale);

export { loadMetadataUi, readMetadataRuntime };
