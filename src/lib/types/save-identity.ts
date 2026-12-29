/** A farm's stable identity. Missing facts stay unknown; names never participate in identity. */
interface FarmIdentity {
  creationVersion: { major: number; minor: number; patch: number; pre: null | string } | null;
  saveNumber: null | string;
}

/** The last manual import, carried with progress in storage and backups. */
interface SaveImportMetadata {
  farmName: null | string;
  identity: FarmIdentity;
  importedAt: number;
  playerName: null | string;
}

export type { FarmIdentity, SaveImportMetadata };
