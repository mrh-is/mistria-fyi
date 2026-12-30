import type { Runtime } from "wuchale/runtime";

import { readAboutRuntime } from "../about-ui.js";

const getRuntime = (): Runtime => readAboutRuntime();
const getRuntimeRx = (): Runtime => readAboutRuntime();

export { getRuntime, getRuntimeRx };
