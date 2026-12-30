import { progressSyncing } from "#lib/progress/index.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { toBase64url } from "../follow/encoding.js";
import type { LocalSaveResult } from "../receiver/contract.js";
import { fileOf } from "../save-source.js";
import type { SaveSource } from "../save-source.js";
import type { CourierOptions, SaveRead } from "./contract.js";
import type { SaveWatcher } from "./save-watcher.js";
import type { CourierSession } from "./session.js";
import type { SaveUploads } from "./uploads.js";
import { TASK_TIMEOUT_MS, within } from "./within.js";

/**
 * Why the save is being read. `change` skips a save it already handled; `force` handles it again; &
 * `check` also looks in the mailbox, whose envelope can expire with nothing changing.
 */
type ReadMode = "change" | "check" | "force";

const pinSave = async (source: SaveSource): Promise<SaveRead> => {
  const file = await fileOf(source);
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    file: new File([bytes], file.name, { lastModified: file.lastModified }),
    hash: toBase64url(new Uint8Array(digest)),
  };
};

/** Reads the save file, then applies it here & uploads it, side by side. */
class SaveReader {
  #lastHash: string | undefined;
  readonly #applyLocal: CourierOptions["applyLocal"];
  readonly #session: Stateful<CourierSession>;
  readonly #taskTimeoutMs: number;
  readonly #uploads: Stateful<SaveUploads>;
  readonly #watcher: Stateful<SaveWatcher>;

  constructor(
    session: Stateful<CourierSession>,
    { applyLocal, taskTimeoutMs = TASK_TIMEOUT_MS }: CourierOptions,
    {
      uploads,
      watcher,
    }: Readonly<{ uploads: Stateful<SaveUploads>; watcher: Stateful<SaveWatcher> }>,
  ) {
    this.#session = session;
    this.#applyLocal = applyLocal;
    this.#taskTimeoutMs = taskTimeoutMs;
    this.#uploads = uploads;
    this.#watcher = watcher;
  }

  /** Forgets the last save, so the next read handles the file whatever it holds. */
  forget(): void {
    this.#lastHash = undefined;
  }

  async readAndHandle(mode: ReadMode): Promise<void> {
    const isCurrent = this.#session.checkpoint();
    const { source } = this.#watcher;
    const read = source && (await this.#read(source));
    if (!read || !isCurrent()) {
      return;
    }
    const changed = read.hash !== this.#lastHash;
    this.#lastHash = read.hash;
    if (changed || mode !== "change") {
      await this.#handle(read, mode);
    }
  }

  async #read(source: SaveSource): Promise<SaveRead | undefined> {
    const isCurrent = this.#session.checkpoint();
    try {
      const read = await pinSave(source);
      if (!isCurrent()) {
        return undefined;
      }
      this.#watcher.noteFile(read.file);
      return read;
    } catch (error) {
      // No file is the game's replacement mid-swap until the polls say otherwise.
      if (isCurrent()) {
        this.#watcher.noteNoAccess(error);
      }
      return undefined;
    }
  }

  async #handle(read: SaveRead, mode: ReadMode): Promise<void> {
    const isCurrent = this.#session.checkpoint();
    if (read.file.name !== this.#session.status.fileName) {
      this.#session.setStatus({ fileName: read.file.name });
    }
    const [applied, prunable] = await Promise.all([
      this.#applyHere(read.file),
      this.#uploads.upload(read, mode === "check"),
    ]);
    if (isCurrent()) {
      const unreadable = applied === "unreadable" || !prunable;
      this.#session.setStatus({ trouble: unreadable ? "unreadable" : undefined });
    }
  }

  async #applyHere(file: File): Promise<LocalSaveResult> {
    // A store that can't show its lane is never applied to; the upload still goes.
    if (progressSyncing.syncLane?.kind !== "computer") {
      return "blocked";
    }
    try {
      return await within(this.#applyLocal(file), "write-failed", this.#taskTimeoutMs);
    } catch {
      return "write-failed";
    }
  }
}

export { SaveReader };
