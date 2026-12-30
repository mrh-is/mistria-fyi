/** A farm's stable identity. Missing facts stay unknown; names never participate in identity. */
interface FarmIdentity {
  readonly creationVersion: {
    readonly major: number;
    readonly minor: number;
    readonly patch: number;
    readonly pre: null | string;
  } | null;
  readonly saveNumber: null | string;
}

/** The last manual import, carried with progress in storage and backups. */
interface SaveImportMetadata {
  readonly farmName: null | string;
  readonly identity: FarmIdentity;
  readonly importedAt: number;
  readonly playerName: null | string;
}

export type { FarmIdentity, SaveImportMetadata };
