/**
 * All parsed save sections bundled together. `player`, `gamedata`, & `quests` record progress;
 * `header` & `info` hold the facts that identify a save (its playtime & creation version).
 */
interface SaveBundle {
  readonly gamedata?: SaveSection;
  readonly header?: SaveSection;
  readonly info?: SaveSection;
  readonly player?: SaveSection;
  readonly quests?: SaveSection;
  /** Random game number in a native save filename, independent of its autosave/manual slot. */
  readonly saveNumber?: string;
}

/** The sections that record progress; a bundle needs at least one of them to import. */
const PROGRESS_SECTIONS = ["gamedata", "player", "quests"] as const;
/** The sections that only identify a save. */
const IDENTITY_SECTIONS = ["header", "info"] as const;
type SaveSectionName = (typeof IDENTITY_SECTIONS)[number] | (typeof PROGRESS_SECTIONS)[number];

/**
 * One parsed save section. Its fields are untrusted JSON until `extractSave` reads them field by
 * field.
 */
type SaveSection = Readonly<Record<string, unknown>>;

const isProgressSection = (name: string): name is (typeof PROGRESS_SECTIONS)[number] =>
  (PROGRESS_SECTIONS as readonly string[]).includes(name);

const isIdentitySection = (name: string): name is (typeof IDENTITY_SECTIONS)[number] =>
  (IDENTITY_SECTIONS as readonly string[]).includes(name);

/** Whether a bundle holds any progress, rather than only a save's identity. */
const hasProgressSection = (bundle: SaveBundle): boolean =>
  PROGRESS_SECTIONS.some((name) => bundle[name] !== undefined);

/** Whether a parsed JSON value can be a save section: an object, but not an array or `null`. */
const isSaveSection = (value: unknown): value is SaveSection =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export {
  hasProgressSection,
  IDENTITY_SECTIONS,
  isIdentitySection,
  isProgressSection,
  isSaveSection,
  PROGRESS_SECTIONS,
};
export type { SaveBundle, SaveSection, SaveSectionName };
