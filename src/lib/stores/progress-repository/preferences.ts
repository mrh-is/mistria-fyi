import { isRecord } from "#lib/utils/record.js";

import type { SerializedPreferences } from "./contract.js";

const createDefaultPreferences = (): SerializedPreferences => ({
  everythingGrouping: "category",
  showSpoilers: false,
});

/** Reads stored preferences, defaulting each missing or invalid field. */
const deserializePreferences = (json: null | string): SerializedPreferences => {
  const defaults = createDefaultPreferences();
  if (json === null) {
    return defaults;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return defaults;
  }
  if (!isRecord(parsed)) {
    return defaults;
  }

  // Older builds also stored `availabilityWindows`; the next write leaves it behind.
  return {
    everythingGrouping: parsed.everythingGrouping === "source" ? "source" : "category",
    showSpoilers:
      typeof parsed.showSpoilers === "boolean" ? parsed.showSpoilers : defaults.showSpoilers,
  };
};

const serializePreferences = (state: SerializedPreferences): string => {
  const preferences: SerializedPreferences = {
    everythingGrouping: state.everythingGrouping,
    showSpoilers: state.showSpoilers,
  };
  return JSON.stringify(preferences);
};

export { createDefaultPreferences, deserializePreferences, serializePreferences };
