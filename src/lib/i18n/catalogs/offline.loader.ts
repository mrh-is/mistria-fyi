import toRuntime from "wuchale/runtime";
import type { Runtime } from "wuchale/runtime";

// oxlint-disable-next-line import/no-namespace -- Wuchale's `toRuntime` takes the whole compiled catalog
import * as source from "./.wuchale/offline.0.en.compiled.js";

// Build tools read the original source; test transforms recover the same English copy.
const runtime = toRuntime(source, "en");
const getRuntime = (): Runtime => runtime;
const getRuntimeRx = (): Runtime => runtime;

export { getRuntime, getRuntimeRx };
