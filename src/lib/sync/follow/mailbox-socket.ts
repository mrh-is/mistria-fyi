import { isRecord } from "#lib/utils/record.js";
import { mailboxPath } from "#relay/wire";

import { isCounter } from "./envelope.js";
import type { MailboxId } from "./keys.js";
import type { ReadResult } from "./relay-client.js";
import { RELAY_ORIGIN } from "./relay-client.js";

/** What the relay pushes over a mailbox's socket: its state on connecting, then each change. */
type MailboxPush = Extract<ReadResult, { kind: "empty" | "envelope" | "retired" }>;

const parseJson = (data: unknown): unknown => {
  try {
    return typeof data === "string" ? JSON.parse(data) : undefined;
  } catch {
    return undefined;
  }
};

/** A push's JSON, or `undefined` when it isn't one this client understands. */
const parseMailboxPush = (data: unknown): MailboxPush | undefined => {
  const message = parseJson(data);
  if (!isRecord(message)) {
    return undefined;
  }
  switch (message.state) {
    case "empty":
    case "retired": {
      return { kind: message.state };
    }
    case "envelope": {
      return parseEnvelopePush(message);
    }
    default: {
      return undefined;
    }
  }
};

const parseEnvelopePush = ({
  counter,
  envelope: encoded,
  version,
}: Readonly<Record<string, unknown>>): MailboxPush | undefined => {
  if (
    typeof encoded !== "string" ||
    !isCounter(counter) ||
    typeof version !== "number" ||
    !Number.isInteger(version)
  ) {
    return undefined;
  }
  try {
    const envelope = Uint8Array.from(atob(encoded), (char) => char.codePointAt(0) ?? 0);
    return { counter, envelope, kind: "envelope", version };
  } catch {
    return undefined;
  }
};

interface MailboxSubscriber {
  /** The socket closed or never opened; nothing more will arrive on this subscription. */
  readonly onclose: () => void;
  readonly onpush: (push: MailboxPush) => void;
}

type SocketConstructor = new (url: string) => WebSocket;

const openSocket = (url: string, Socket: SocketConstructor): undefined | WebSocket => {
  try {
    return new Socket(url);
  } catch {
    return undefined;
  }
};

interface MailboxConnection {
  readonly origin?: string;
  readonly Socket?: SocketConstructor;
}

/**
 * Subscribes to a mailbox over the relay's hibernating WebSocket. Returns a function that closes
 * it, after which neither handler runs. Read-only: any message a client sent would close the socket.
 */
const subscribeToMailbox = (
  mailboxId: MailboxId,
  { onclose, onpush }: MailboxSubscriber,
  { origin = RELAY_ORIGIN, Socket = WebSocket }: MailboxConnection = {},
): (() => void) => {
  let closed = false;
  const end = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    onclose();
  };
  const socket = openSocket(`${origin.replace(/^http/u, "ws")}${mailboxPath(mailboxId)}`, Socket);
  if (!socket) {
    queueMicrotask(end);
    return () => {
      closed = true;
    };
  }
  socket.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (closed) {
      return;
    }
    const push = parseMailboxPush(event.data);
    if (push) {
      onpush(push);
    }
  });
  socket.addEventListener("close", end);
  socket.addEventListener("error", end);
  return () => {
    closed = true;
    socket.close();
  };
};

export { parseMailboxPush, subscribeToMailbox };
export type { MailboxPush, MailboxSubscriber };
