import type { TrackerData } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

/**
 * A registry whose entities get more fields after extraction, such as their sources & visibility.
 * The registry keeps its entities, and what an entity's fields hold is replaced, never edited.
 */
type EditableRegistry<Registry> = { readonly [Id in keyof Registry]: Stateful<Registry[Id]> };

type EditableKey =
  | "almanac"
  | "animals"
  | "cosmetics"
  | "items"
  | "recipes"
  | "stores"
  | "villagers";

/**
 * Tracker data as enrichment edits it. `Mutable<TrackerData>` would also make every source &
 * condition list writable, and the shared read-only ones couldn't be assigned to it.
 */
type EditableTrackerData = {
  readonly [Key in EditableKey]: EditableRegistry<TrackerData[Key]>;
} & {
  readonly mines: {
    readonly spells: EditableRegistry<TrackerData["mines"]["spells"]>;
  } & Omit<TrackerData["mines"], "spells">;
  readonly mount: {
    readonly appearances: EditableRegistry<TrackerData["mount"]["appearances"]>;
    readonly perks: EditableRegistry<TrackerData["mount"]["perks"]>;
  };
  readonly quests: {
    readonly [Type in keyof TrackerData["quests"]]: EditableRegistry<TrackerData["quests"][Type]>;
  };
} & Omit<TrackerData, "categoryVisibility" | "mines" | "mount" | "quests" | EditableKey> &
  Stateful<Pick<TrackerData, "categoryVisibility">>;

export type { EditableRegistry, EditableTrackerData };
