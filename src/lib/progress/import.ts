import type { ProgressRepository } from "#lib/stores/progress-repository/contract.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";

interface ImportShell {
  readonly lastImport: null | SaveImportMetadata;
}

interface ImportFacade {
  /** The farm & player from the last save import, or null before the first one. */
  readonly lastImport: null | SaveImportMetadata;
  /**
   * Applies a native save additively. The farm decision, lane guard, & write all use the latest
   * stored value, so another tab cannot start sync or change farms behind the import.
   */
  readonly mergeFromSave: ProgressRepository["merge"];
}

/** Manual saves merge through the repository’s locked, additive write path. */
export const createImportFacade = (
  repository: Pick<ProgressRepository, "merge">,
  shell: ImportShell,
): ImportFacade => ({
  get lastImport(): null | SaveImportMetadata {
    return shell.lastImport;
  },
  mergeFromSave: repository.merge,
});
