import type { Stateful } from "#lib/utils/mutable.js";

import { HOUR } from "./shared.js";
import { FOLLOW_PROTOCOL_VERSION } from "./wire.js";
import type { MailboxPushMessage } from "./wire.js";

/** What each follower socket carries through hibernation. */
interface SocketAttachment {
  readonly openedAt: number;
}

/** Followers one mailbox holds at once; a player's own devices fit well under it. */
const MAX_FOLLOWERS = 20;
/** A follower reconnects (& reads again) after this long, so no socket outlives it by much. */
const SOCKET_LIFETIME_HOURS = 6;
const SOCKET_LIFETIME = SOCKET_LIFETIME_HOURS * HOUR;

/** WebSocket close codes: https://www.rfc-editor.org/rfc/rfc6455#section-7.4.1 */
const CLOSE_NORMAL = 1000;
const CLOSE_POLICY_VIOLATION = 1008;
const CLOSE_INTERNAL_ERROR = 1011;

const socketDeadline = (socket: WebSocket): number => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this class writes attachments, as SocketAttachment
  const attachment = socket.deserializeAttachment() as null | SocketAttachment;
  return (attachment?.openedAt ?? 0) + SOCKET_LIFETIME;
};

const closeExpired = (socket: WebSocket): void => {
  try {
    socket.close(CLOSE_NORMAL, "expired");
  } catch {
    // Already closing; the client reconnects either way.
  }
};

const pushMessage = (message: MailboxPushMessage): string => JSON.stringify(message);

const envelopeMessage = (counter: number, bytes: ArrayBuffer): string => {
  // A loop avoids spreading a 256 KiB array onto the JavaScript call stack.
  let binary = "";
  for (const byte of new Uint8Array(bytes)) {
    binary += String.fromCodePoint(byte);
  }
  return pushMessage({
    counter,
    envelope: btoa(binary),
    state: "envelope",
    version: FOLLOW_PROTOCOL_VERSION,
  });
};

/** One mailbox's follower sockets, which outlive the object's memory through hibernation. */
class Followers {
  readonly #ctx: Stateful<DurableObjectState>;

  constructor(ctx: Stateful<DurableObjectState>) {
    this.#ctx = ctx;
  }

  /** Accepts a follower. Returns both ends of its socket, & when the socket must close. */
  accept(now: number): { client: WebSocket; deadline: number; server: WebSocket } {
    const { 0: client, 1: server } = new WebSocketPair();
    this.#ctx.acceptWebSocket(server);
    server.serializeAttachment({ openedAt: now } satisfies SocketAttachment);
    return { client, deadline: now + SOCKET_LIFETIME, server };
  }

  broadcast(message: string, close = false): void {
    for (const socket of this.#ctx.getWebSockets()) {
      try {
        socket.send(message);
        if (close) {
          socket.close(CLOSE_NORMAL, "retired");
        }
      } catch {
        // A disconnected follower does not block persistence or other followers.
        socket.close(CLOSE_INTERNAL_ERROR, "reconnect");
      }
    }
  }

  /**
   * Ends the expired sockets, then counts the rest & finds the earliest lifetime deadline among them.
   * A socket from before attachments existed counts as expired.
   */
  sweep(now: number): { next: number; open: number } {
    // A socket already closing, such as after a failed send, no longer holds a place.
    const sockets = this.#ctx
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.READY_STATE_OPEN)
      .map((socket) => ({ deadline: socketDeadline(socket), socket }));
    const isExpired = ({ deadline }: Readonly<{ deadline: number }>): boolean => now >= deadline;
    for (const { socket } of sockets.filter((entry) => isExpired(entry))) {
      closeExpired(socket);
    }
    const open = sockets.filter((entry) => !isExpired(entry));
    return { next: Math.min(...open.map(({ deadline }) => deadline)), open: open.length };
  }
}

export {
  CLOSE_INTERNAL_ERROR,
  CLOSE_NORMAL,
  CLOSE_POLICY_VIOLATION,
  envelopeMessage,
  Followers,
  MAX_FOLLOWERS,
  pushMessage,
};
