import type { Runtime } from "wuchale/runtime";

import { readAboutRuntime } from "../about-ui.js";

export const getRuntime = (): Runtime => readAboutRuntime();
export const getRuntimeRx = (): Runtime => readAboutRuntime();
