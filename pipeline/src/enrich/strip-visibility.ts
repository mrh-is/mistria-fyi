import type { TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

const isAlwaysVisible = (visibility: undefined | VisibilityCondition): boolean =>
  visibility === undefined || visibility.type === "always";

const stripEntityVisibility = (
  entities: Record<string, { visibility?: undefined | VisibilityCondition }>,
): void => {
  for (const entity of Object.values(entities)) {
    if (isAlwaysVisible(entity.visibility)) {
      delete entity.visibility;
    }
  }
};

const stripAcquisitionSourceVisibility = (trackerData: TrackerData): void => {
  for (const entity of [
    ...Object.values(trackerData.items),
    ...Object.values(trackerData.recipes),
    ...Object.values(trackerData.cosmetics),
  ]) {
    for (const source of entity.sources) {
      if ("visibility" in source && isAlwaysVisible(source.visibility)) {
        delete source.visibility;
      }
    }
  }
};

const stripCategoryVisibility = (trackerData: TrackerData): void => {
  const filtered: Partial<Record<string, VisibilityCondition>> = {};
  for (const [key, vis] of Object.entries(trackerData.categoryVisibility)) {
    if (!isAlwaysVisible(vis)) {
      filtered[key] = vis;
    }
  }
  trackerData.categoryVisibility = filtered;
};

const stripAllAlwaysVisibility = (trackerData: TrackerData): void => {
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
