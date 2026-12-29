import type { Stateful } from "#lib/utils/mutable.js";

import type { SaveFileHandle, SaveSource } from "../save-source.js";
import type {
  CourierOptions,
  CourierStatus,
  SaveObserver,
  SaveObserverConstructor,
} from "./contract.js";
import type { CourierSession } from "./session.js";

/** How often the courier checks a watched file, in case its observer missed something. */
const BACKSTOP_POLL_MS = 60_000;

/** How long a burst of observer records has to settle into one read. */
const COALESCE_MS = 500;

/** How many polls in a row must find no file before the player hears about it. */
const MOVED_AFTER_FAILED_POLLS = 2;

/** `appeared` is the usual one: the game replaces its save rather than rewriting it. */
const CHANGES: ReadonlySet<string> = new Set(["appeared", "modified", "moved", "unknown"]);

const nameOf = (error: unknown): string | undefined =>
  error instanceof Error ? error.name : undefined;

const defaultObserver = (): SaveObserverConstructor | undefined =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript doesn't declare this new API; a browser without it returns undefined
  (globalThis as { FileSystemObserver?: SaveObserverConstructor }).FileSystemObserver;

/** Holds the save file being followed, & notices when it changes, moves, or needs access again. */
class SaveWatcher {
  source: SaveSource | undefined;
  #coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  #failedPolls = 0;
  #fingerprint: { modified: number; size: number } | undefined;
  #observer: SaveObserver | undefined;
  #pollTimer: ReturnType<typeof setInterval> | undefined;
  readonly #coalesceMs: number;
  readonly #observerClass: () => SaveObserverConstructor | undefined;
  readonly #onchange: () => Promise<void>;
  readonly #pollMs: number;
  readonly #session: Stateful<CourierSession>;

  /** `onchange` reads the file. It runs on the session's queue. */
  constructor(
    session: Stateful<CourierSession>,
    {
      coalesceMs = COALESCE_MS,
      observer = defaultObserver,
      pollMs = BACKSTOP_POLL_MS,
    }: CourierOptions,
    onchange: () => Promise<void>,
  ) {
    this.#session = session;
    this.#coalesceMs = coalesceMs;
    this.#observerClass = observer;
    this.#pollMs = pollMs;
    this.#onchange = onchange;
  }

  get sourceKind(): CourierStatus["source"] {
    if (this.source?.kind === "handle") {
      return "watched";
    }
    return this.source ? "file" : "none";
  }

  /** Follows a different save file from here on. */
  replace(source: SaveSource): void {
    this.source = source;
    this.#forgetFile();
  }

  startPolling(): void {
    if (this.#pollTimer !== undefined || this.source?.kind !== "handle") {
      return;
    }
    this.#pollTimer = setInterval(() => {
      void this.#session.enqueue(() => this.poll());
    }, this.#pollMs);
  }

  /** Stops the observer & the timers, & keeps the source. */
  stop(): void {
    this.#observer?.disconnect();
    this.#observer = undefined;
    clearInterval(this.#pollTimer);
    this.#pollTimer = undefined;
    clearTimeout(this.#coalesceTimer);
    this.#coalesceTimer = undefined;
  }

  /** Leading ended: stops watching, & forgets what the file looked like. */
  end(): void {
    this.stop();
    this.#forgetFile();
  }

  /** The file is there: whatever the last failed read reported is over, & watching can resume. */
  noteFile(file: File): void {
    this.#failedPolls = 0;
    this.#fingerprint = { modified: file.lastModified, size: file.size };
    const { trouble } = this.#session.status;
    if (trouble === "moved" || trouble === "reallow") {
      this.#session.setStatus({ trouble: undefined });
    }
    this.#observe();
  }

  /** Says so when a read failed for lack of access. Returns whether that's why it failed. */
  noteNoAccess(error: unknown): boolean {
    if (nameOf(error) !== "NotAllowedError") {
      return false;
    }
    this.#session.setStatus({ trouble: "reallow" });
    return true;
  }

  /** Checks the watched file now, & reads it if it looks different. */
  async poll(): Promise<void> {
    if (this.source?.kind === "handle") {
      await this.#checkFile(this.source.handle);
    }
  }

  async #checkFile(handle: Readonly<SaveFileHandle>): Promise<void> {
    const isCurrent = this.#session.checkpoint();
    let file: File;
    try {
      file = await handle.getFile();
    } catch (error) {
      if (isCurrent()) {
        this.#noteFailedPoll(error);
      }
      return;
    }
    if (isCurrent()) {
      await this.#compare(file);
    }
  }

  async #compare(file: File): Promise<void> {
    const last = this.#fingerprint;
    if (file.size === last?.size && file.lastModified === last.modified) {
      this.noteFile(file);
    } else {
      await this.#onchange();
    }
  }

  #noteFailedPoll(error: unknown): void {
    if (this.noteNoAccess(error)) {
      return;
    }
    this.#failedPolls += 1;
    if (this.#failedPolls >= MOVED_AFTER_FAILED_POLLS) {
      this.#session.setStatus({ trouble: "moved" });
    }
  }

  #forgetFile(): void {
    this.#failedPolls = 0;
    this.#fingerprint = undefined;
  }

  /** Starts a new observer if there's none. Only a file that's there gets here. */
  #observe(): void {
    if (this.#observer || this.source?.kind !== "handle") {
      return;
    }
    const Observer = this.#observerClass();
    if (!Observer) {
      return;
    }
    const made = new Observer((records) => {
      if (this.#observer === made) {
        this.#handleRecords(records, made);
      }
    });
    this.#observer = made;
    void this.#startObserving(made, this.source.handle);
  }

  async #startObserving(made: SaveObserver, handle: Readonly<SaveFileHandle>): Promise<void> {
    try {
      await made.observe(handle);
    } catch {
      // A later read tries again.
      if (this.#observer === made) {
        this.#dropObserver(made);
      }
    }
  }

  #dropObserver(ended: SaveObserver): void {
    ended.disconnect();
    this.#observer = undefined;
  }

  #handleRecords(records: readonly { readonly type: string }[], from: SaveObserver): void {
    // An ended observer reports nothing again, even once the file's back. A `disappeared` file may
    // just be the replacement's brief gap, so that one keeps watching.
    if (records.some(({ type }) => type === "errored")) {
      this.#dropObserver(from);
    }
    if (this.#coalesceTimer !== undefined || !records.some(({ type }) => CHANGES.has(type))) {
      return;
    }
    this.#coalesceTimer = setTimeout(() => {
      this.#coalesceTimer = undefined;
      void this.#session.enqueue(this.#onchange);
    }, this.#coalesceMs);
  }
}

export { SaveWatcher };
