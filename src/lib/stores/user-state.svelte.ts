import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import type { FactProvenance, Resolution } from "#lib/engine/provenance.js";
import { progressFingerprint } from "#lib/engine/tracking-reminders.js";
import { isWeatherInSeason } from "#lib/engine/world-state.js";
import { createBackupFacade } from "#lib/progress/backup.js";
import { createImportFacade } from "#lib/progress/import.js";
import { createSyncFacade } from "#lib/progress/sync.svelte.js";
import { copyDeviceLocal } from "#lib/sync/lane-state.js";
import type { TrackingReminders } from "#lib/sync/lane-state.js";
import type { JsonValue, Season, Weather } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { UserState } from "./progress-default-state.js";
import { createHandEdits } from "./progress-hand-edits.svelte.js";
import type { PersistenceFailureKind } from "./progress-repository/contract.js";
import { createProgressShell } from "./progress-shell.svelte.js";
import type { LoadedProgress } from "./progress-storage/loaded-progress.js";

const shell = createProgressShell();
const { persistence, repository } = shell;
const hand = createHandEdits(shell);
let resetGeneration = 0;

const replaceProgress = (loaded: Mutable<Omit<LoadedProgress, "local">>): void => {
  hand.clearStarterItems();
  shell.replaceProgress(loaded);
};

repository.onExternalChange(replaceProgress);

const progressBackup = createBackupFacade(repository, {
  clearLaneChoice() {
    resetGeneration += 1;
    hand.takePendingHandEdit();
  },
  emptyProgress: shell.emptyProgress,
  get local() {
    return shell.local;
  },
  set local(value) {
    shell.local = value;
  },
  replaceProgress,
  resetState() {
    hand.clearStarterItems();
    shell.resetState();
  },
  snapshot: shell.snapshot,
  get unreadableData() {
    return persistence.unreadableData;
  },
});

const progressImport = createImportFacade(repository, {
  get lastImport() {
    return shell.state.lastImport;
  },
});

const progressSyncing = createSyncFacade(repository, {
  get canStartTrackingByHand() {
    return hand.canStartTrackingByHand;
  },
  chooseSync: hand.chooseSync,
  get clockFarm() {
    return shell.state.lastImport?.identity ?? null;
  },
  emptyProgress: shell.emptyProgress,
  get laneChoiceNeeded() {
    return hand.laneChoiceNeeded;
  },
  get local() {
    return shell.local;
  },
  get ready() {
    return persistence.ready;
  },
  get resetGeneration() {
    return resetGeneration;
  },
  takePendingHandEdit: hand.takePendingHandEdit,
  get worldState() {
    return shell.state.worldState;
  },
});

const core = {
  dismissPersistenceWarning: repository.dismissWarning,
  /** How many progress facts this device holds; see `progressFacts`. */
  get factCount(): number {
    return shell.facts.size;
  },
  get hasAnyProgress(): boolean {
    return shell.facts.size > 0;
  },
  /** Remembers “keep mine” for a fact against the save value the player declined. */
  keepMine(key: string, saveValue: JsonValue) {
    shell.history.resolutions[key] = { saveValue };
  },
  /** The playtime of the last applied save, if any. */
  get lastSavePlaytime(): number | undefined {
    return shell.history.lastSavePlaytime;
  },
  loadFromStorage: repository.read,
  mergeFromSave: progressImport.mergeFromSave,
  get persistenceFailed(): boolean {
    return persistence.failureGeneration > 0;
  },
  get persistenceFailureGeneration(): number {
    return persistence.failureGeneration;
  },
  get persistenceFailureKind(): PersistenceFailureKind {
    return persistence.failureKind;
  },
  /** What category projections read, so every page counts, dims, & filters rows alike. */
  get progressContext() {
    return shell.progressContext;
  },
  /** A digest of progress facts, which changes whenever progress does. */
  get progressFingerprint(): string {
    return progressFingerprint(shell.facts);
  },
  get progressionState() {
    return shell.progressionState;
  },
  /** Where a fact came from, if it has been recorded; see `factKey`. */
  provenanceOf(key: string): FactProvenance | undefined {
    return shell.history.provenance[key];
  },
  /** The data-loss reminders this device has shown; see `tracking-reminders.ts`. */
  get reminders(): TrackingReminders | undefined {
    return shell.local.reminders;
  },
  /** The player's “keep mine” for a fact, if any; see `resolutionHolds`. */
  resolutionOf(key: string): Readonly<Resolution> | undefined {
    return shell.history.resolutions[key];
  },
  setCalendarDate(season: Season, day: number | undefined, year: number | undefined) {
    if (day !== undefined && (!Number.isInteger(day) || day < 1 || day > DAYS_PER_SEASON)) {
      return;
    }
    if (year !== undefined && (!Number.isSafeInteger(year) || year < 1)) {
      return;
    }
    const { saveDate, weather } = shell.state.worldState;
    shell.state.worldState = {
      ...(day === undefined ? {} : { day }),
      ...(saveDate === undefined ? {} : { saveDate }),
      season,
      weather: isWeatherInSeason(weather, season) ? weather : "calm",
      ...(year === undefined ? {} : { year }),
    };
  },
  setEverythingGrouping(grouping: "category" | "source") {
    shell.state.everythingGrouping = grouping;
  },
  setSeason(season: Season) {
    const { worldState } = shell.state;
    if (season === worldState.season) {
      return;
    }
    userState.setCalendarDate(season, undefined, worldState.year);
  },
  setWeather(weather: Weather) {
    if (isWeatherInSeason(weather, shell.state.worldState.season)) {
      shell.state.worldState.weather = weather;
    }
  },
  get state(): DeepReadonly<UserState> {
    return shell.state;
  },
  toggleShowSpoilers() {
    shell.state.showSpoilers = !shell.state.showSpoilers;
  },
  /** Records a reminder as a patch to the stored `local` section. */
  updateReminders(
    change: (current: TrackingReminders | undefined) => TrackingReminders,
  ): Promise<boolean> {
    return repository.writeLocal((stored) => ({
      ...copyDeviceLocal(stored),
      reminders: change(stored.reminders),
    }));
  },
};

// Copy descriptors so the compatibility API's getters keep reading live state.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the descriptors copied here are exactly those of the types joined below
const userState = Object.defineProperties(core, {
  ...Object.getOwnPropertyDescriptors(hand.actions),
  ...Object.getOwnPropertyDescriptors(progressBackup),
  ...Object.getOwnPropertyDescriptors(progressSyncing),
}) as typeof core & typeof hand.actions & typeof progressBackup & typeof progressSyncing;

export type { UserState } from "./progress-default-state.js";
export type {
  PersistenceFailureKind,
  SerializedPreferences,
} from "./progress-repository/contract.js";
export { PERSIST_DEBOUNCE_MS } from "./progress-repository/save-timer.js";
export type { QuestCompletion } from "#lib/engine/progress-edits.js";
export type { BackupRestoreErrorKind, BackupRestoreResult } from "#lib/progress/backup.js";
export type {
  SyncApplyOutcome,
  SyncApplyQuestion,
  SyncedSave,
  TrackingLane,
  TrackingReminders,
} from "#lib/sync/lane-state.js";
export { progressBackup, progressImport, progressSyncing, userState };
