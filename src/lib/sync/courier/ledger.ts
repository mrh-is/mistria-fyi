import { minValue, number, object, optional, pipe, safeInteger, safeParse, string } from "valibot";
import type { InferOutput } from "valibot";

import { progressSyncing } from "#lib/progress/index.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { tryGetItem, trySetItem } from "#lib/utils/local-storage.js";

/** The upload ledger stays separate from progress, so resets never restart its counter. */
const SYNC_UPLOADS_STORAGE_KEY = "mistria-fyi:sync-uploads";

const StoredCodeSchema = object({ key: string(), token: string() });

const UploadLedgerSchema = object({
  /**
   * The shared code, copied from the lane. A store that loads quarantined or from a newer build can't
   * show its lane, & this is what keeps uploads going until it's sorted out.
   */
  code: optional(StoredCodeSchema),
  /** The highest counter ever reserved, in any mailbox. */
  counter: pipe(number(), safeInteger(), minValue(0)),
  hash: optional(string()),
  mailboxId: optional(string()),
});

type UploadLedger = InferOutput<typeof UploadLedgerSchema>;

const readLedger = (): UploadLedger => {
  const stored = tryGetItem(SYNC_UPLOADS_STORAGE_KEY);
  if (!stored.ok || stored.value === null) {
    return { counter: 0 };
  }
  try {
    const parsed = safeParse(UploadLedgerSchema, JSON.parse(stored.value));
    return parsed.success ? parsed.output : { counter: 0 };
  } catch {
    return { counter: 0 };
  }
};

const writeLedger = (ledger: UploadLedger): void => {
  trySetItem(SYNC_UPLOADS_STORAGE_KEY, JSON.stringify(ledger));
};

const sharedCode = (): DeepReadonly<{ key: string; token: string }> | undefined => {
  const lane = progressSyncing.syncLane;
  if (lane?.kind === "computer") {
    return lane.code;
  }
  return progressSyncing.syncBlocked ? readLedger().code : undefined;
};

/** Keeps the ledger's copy of the code in step with the lane, while the lane can be read. */
const mirrorCode = (): void => {
  const lane = progressSyncing.syncLane;
  if (lane?.kind !== "computer" && progressSyncing.syncBlocked) {
    return;
  }
  const code = lane?.kind === "computer" ? lane.code : undefined;
  const ledger = readLedger();
  if (code?.key === ledger.code?.key && code?.token === ledger.code?.token) {
    return;
  }
  const { code: _old, ...rest } = ledger;
  writeLedger(code ? { ...rest, code: { key: code.key, token: code.token } } : rest);
};

export { mirrorCode, readLedger, sharedCode, writeLedger };
