import trackerDataJson from "./tracker-data.json";
import { buildTrackerIndex } from "./tracker-index.js";

import type { TrackerData } from "#lib/types/tracker-data.js";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tracker-data-schema.test.ts checks the generated file against the TrackerData schema
export const trackerData = trackerDataJson as unknown as TrackerData;
export const trackerIndex = buildTrackerIndex(trackerData);
