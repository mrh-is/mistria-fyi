import type { TrackerData } from "#lib/types/tracker-data.js";

import trackerDataJson from "./tracker-data.json";
import { buildTrackerIndex } from "./tracker-index.js";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tracker-data-schema.test.ts checks the generated file against the TrackerData schema
const trackerData = trackerDataJson as unknown as TrackerData;
const trackerIndex = buildTrackerIndex(trackerData);

export { trackerData, trackerIndex };
