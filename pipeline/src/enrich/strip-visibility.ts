import type { Source } from "#lib/types/acquisition.js";
import type { TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { EditableTrackerData } from "./editable-tracker-data.js";

const isAlwaysVisible = (visibility: undefined | VisibilityCondition): boolean =>
  visibility === undefined || visibility.type === "always";

const stripEntityVisibility = (
  entities: Readonly<Record<string, Stateful<{ visibility?: undefined | VisibilityCondition }>>>,
): void => {
  for (const entity of Object.values(entities)) {
    if (isAlwaysVisible(entity.visibility)) {
      delete entity.visibility;
    }
  }
};

const stripAcquisitionSourceVisibility = (trackerData: EditableTrackerData): void => {
  for (const entity of [
    ...Object.values(trackerData.items),
    ...Object.values(trackerData.recipes),
    ...Object.values(trackerData.cosmetics),
  ]) {
    const sources: readonly Stateful<Source>[] = entity.sources;
    for (const source of sources) {
      if ("visibility" in source && isAlwaysVisible(source.visibility)) {
        delete source.visibility;
      }
    }
  }
};

const stripCategoryVisibility = (
  trackerData: Stateful<Pick<TrackerData, "categoryVisibility">>,
): void => {
  const filtered: Partial<Record<string, VisibilityCondition>> = {};
  for (const [key, vis] of Object.entries(trackerData.categoryVisibility)) {
    if (!isAlwaysVisible(vis)) {
      filtered[key] = vis;
    }
  }
  trackerData.categoryVisibility = filtered;
};

const stripAllAlwaysVisibility = (trackerData: EditableTrackerData): void => {
  for (const entities of [
    trackerData.items,
    trackerData.recipes,
    trackerData.cosmetics,
    trackerData.animals,
    trackerData.mines.spells,
    ...Object.values(trackerData.quests),
    trackerData.villagers,
    trackerData.stores,
  ]) {
    stripEntityVisibility(entities);
  }

  stripAcquisitionSourceVisibility(trackerData);

  stripCategoryVisibility(trackerData);
};

export { stripAllAlwaysVisibility };
