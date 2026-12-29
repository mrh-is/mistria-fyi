import type { Stateful } from "#lib/utils/mutable.js";

import type { ShareResult } from "../follow.js";
import type { MailboxId } from "../follow/keys.js";
import type { ReadResult, RelayClient, UploadResult } from "../follow/relay-client.js";
import { makeNewCode } from "../sharing.js";
import { relayClient } from "../sharing/relay.js";
import type { CourierOptions } from "./contract.js";
import type { SealedUpload } from "./pending-upload.js";
import type { CourierSession } from "./session.js";
import { TASK_TIMEOUT_MS, within } from "./within.js";

/** The courier's requests. None rejects: one that fails or stalls counts as an unreachable relay. */
class CourierRelay {
  readonly #client: () => RelayClient;
  readonly #renewCode: () => Promise<ShareResult>;
  readonly #session: Stateful<CourierSession>;
  readonly #timeoutMs: number;

  constructor(
    session: Stateful<CourierSession>,
    {
      relay = relayClient,
      renewCode = makeNewCode,
      taskTimeoutMs = TASK_TIMEOUT_MS,
    }: CourierOptions,
  ) {
    this.#session = session;
    this.#client = relay;
    this.#renewCode = renewCode;
    this.#timeoutMs = taskTimeoutMs;
  }

  async read(mailboxId: MailboxId): Promise<ReadResult> {
    try {
      return await this.#client().read(mailboxId);
    } catch {
      return { kind: "unreachable" };
    }
  }

  async upload(sealed: SealedUpload): Promise<UploadResult> {
    try {
      return await within<UploadResult>(
        this.#client().upload(sealed.mailboxId, sealed.token, sealed),
        { kind: "unreachable" },
        this.#timeoutMs,
      );
    } catch {
      return { kind: "unreachable" };
    }
  }

  /** Makes a new code in place of a retired one. */
  async renew(): Promise<ShareResult> {
    const renewal = this.#renewCode();
    void this.#noteRenewal(renewal);
    try {
      return await within<ShareResult>(renewal, { kind: "unreachable" }, this.#timeoutMs);
    } catch {
      return { kind: "unreachable" };
    }
  }

  /**
   * Says a new code was made whenever that lands, even after its wait timed out: storing the code
   * sends `update` to upload under it, whatever the attempt that asked for it is doing by then.
   */
  async #noteRenewal(renewal: Promise<ShareResult>): Promise<void> {
    const isCurrent = this.#session.checkpoint();
    try {
      const renewed = await renewal;
      if (renewed.kind === "shared" && isCurrent()) {
        this.#session.setStatus({ codeRenewed: true });
        this.#session.log("code-renewed");
      }
    } catch {
      // The attempt that asked reports this one.
    }
  }
}

export { CourierRelay };
