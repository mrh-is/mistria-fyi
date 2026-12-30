export type { BackupRestoreErrorKind } from "./backup.js";

/** Narrow feature APIs sharing the application’s one progress session. */
export { progressBackup, progressImport, progressSyncing } from "#lib/stores/user-state.svelte.js";

export type { SyncedSave } from "#lib/sync/lane-state.js";
