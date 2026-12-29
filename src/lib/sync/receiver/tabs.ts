import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";

import { syncDiagnostics } from "../diagnostics.svelte.js";
import type { ReceiverOptions, ReceiverStatus, SyncTell } from "./contract.js";

/** Tells other tabs what the leader sees, & carries their answers back to it. */
const RECEIVER_CHANNEL = "mistria-fyi:sync-receiver";

type ChannelMessage =
  | { answer: SyncAnswer; id: string; type: "answer" }
  | { status: ReceiverStatus; type: "status" }
  | { tell: SyncTell; type: "tell" }
  | { type: "hello" }
  | { type: "refresh" }
  | { type: "tells-shown" };

type ChannelListener = (event: MessageEvent<ChannelMessage>) => void;

const defaultChannel = (): BroadcastChannel | undefined =>
  "BroadcastChannel" in globalThis ? new BroadcastChannel(RECEIVER_CHANNEL) : undefined;

/** The status & tells this tab shows, & the channel that shares them with the other tabs. */
class ReceiverTabs {
  #channel: BroadcastChannel | undefined;
  #listener: ChannelListener | undefined;
  #status: ReceiverStatus = { kind: "idle" };
  readonly #openChannel: () => BroadcastChannel | undefined;
  readonly #options: ReceiverOptions;

  constructor(options: ReceiverOptions) {
    this.#options = options;
    this.#openChannel = options.channel ?? defaultChannel;
  }

  get status(): ReceiverStatus {
    return this.#status;
  }

  open(listener: ChannelListener): void {
    this.#channel = this.#openChannel();
    this.#listener = listener;
    this.#channel?.addEventListener("message", listener);
    this.post({ type: "hello" });
  }

  close(): void {
    if (this.#listener) {
      this.#channel?.removeEventListener("message", this.#listener);
    }
    this.#channel?.close();
    this.#channel = undefined;
  }

  post(message: ChannelMessage): void {
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel's `postMessage` has no target origin
      this.#channel?.postMessage(message);
    } catch {
      // A closed channel only costs other tabs a status they can read again.
    }
  }

  /** Shows a status here only, such as one another tab sent. */
  show(status: ReceiverStatus): void {
    this.#status = status;
    this.#options.onstatus?.(status);
  }

  /** Shows this tab's own status in every tab, & logs it when its kind changes. */
  setStatus(next: ReceiverStatus): void {
    if (next.kind !== this.#status.kind) {
      syncDiagnostics.status(next.kind);
    }
    this.show(next);
    this.post({ status: next, type: "status" });
  }

  /** Leaves a tell in every tab. */
  tell(tell: SyncTell): void {
    this.post({ tell, type: "tell" });
    this.#options.ontell?.(tell);
  }

  /** Passes on what another tab said about tells. */
  hear(message: Extract<ChannelMessage, { type: "tell" | "tells-shown" }>): void {
    if (message.type === "tell") {
      this.#options.ontell?.(message.tell);
    } else {
      this.#options.ontellsshown?.();
    }
  }
}

export { ReceiverTabs };
export type { ChannelMessage };
