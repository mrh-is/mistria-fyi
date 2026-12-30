import { describe, expect, it, vi } from "vitest";

import { readProgressBlob } from "#lib/stores/progress-storage.js";
import { serializeStoredProgress } from "#lib/stores/progress-storage/serialize.js";
import { PROGRESS_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import { generateFollowKey, generateWriteToken } from "#lib/sync/follow/codes.js";
import { deriveFollowKeys } from "#lib/sync/follow/keys.js";
import { subscribeToMailbox } from "#lib/sync/follow/mailbox-socket.js";
import { createRelayClient } from "#lib/sync/follow/relay-client.js";
import type { createReceiver as CreateReceiver } from "#lib/sync/receiver.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { requireKind } from "#lib/test-utils/require-kind.js";

import {
  TEST_ORIGIN,
  relayTestFetch,
  relayTestModules,
  relayTestRuntime,
} from "../../../relay/test-runtime.js";

type RelayRuntime = ReturnType<typeof relayTestRuntime>;
type FollowerSocket = NonNullable<Awaited<ReturnType<RelayRuntime["dispatchFetch"]>>["webSocket"]>;

const IP = "192.0.2.1";
const HEADERS = { "CF-Connecting-IP": IP };

const loadStore = async () => {
  const storage = memoryStorage();
  // The store checks for a browser when imported. Keep Node's real socket & lock APIs.
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", storage);
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  return { storage, userState };
};

const startFollowing = (
  { storage, userState }: Awaited<ReturnType<typeof loadStore>>,
  key: ReturnType<typeof generateFollowKey>,
) => {
  userState.loadFromStorage();
  const baseline = readProgressBlob(userState.exportBackup(), "strict");
  const readableBaseline = requireKind(baseline, "ok");
  storage.setItem(
    PROGRESS_STORAGE_KEY,
    serializeStoredProgress(readableBaseline.loaded, {
      syncLane: { key, kind: "following" },
      trackingLane: "sync",
    }),
  );
  userState.loadFromStorage();

  expect(userState.syncLane).toStrictEqual({ key, kind: "following" });
  expect(userState.syncBlocked).toBe(false);
};

const instrumentSockets = () => {
  const opened = vi.fn<() => void>();
  const refused = vi.fn<() => void>();
  // Node's WebSocket accepts extra handshake headers, standing in for the Cloudflare edge.
  const Socket = class extends WebSocket {
    constructor(url: string | URL) {
      super(url, { headers: HEADERS } as unknown as string[]);
      this.addEventListener("open", opened);
      this.addEventListener("error", refused);
    }
  };
  return { Socket, opened, refused };
};

const setUpFollower = async (mf: RelayRuntime) => {
  const { createReceiver } = await import("#lib/sync/receiver.js");
  const relay = createRelayClient(TEST_ORIGIN, relayTestFetch(mf, IP));
  const key = generateFollowKey();
  const token = generateWriteToken();
  const { mailboxId } = await deriveFollowKeys(key);
  const read = vi.fn<typeof relay.read>(relay.read);
  const { opened, refused, connection, receiver } = makeFollower(createReceiver, read);
  return { connection, key, mailboxId, opened, read, receiver, refused, relay, token };
};

const makeFollower = (
  createReceiver: typeof CreateReceiver,
  read: ReturnType<typeof createRelayClient>["read"],
) => {
  const { Socket, opened, refused } = instrumentSockets();
  const connection = { origin: "" };
  const receiver = createReceiver({
    channel: () => {},
    read,
    subscribe: (id, subscriber) =>
      subscribeToMailbox(id, subscriber, { Socket, origin: connection.origin }),
  });
  return { connection, opened, receiver, refused };
};

const openFollowerSlots = async (
  mf: RelayRuntime,
  mailboxId: string,
  occupied: Set<FollowerSocket>,
) => {
  const upgrade = () =>
    mf.dispatchFetch(`${TEST_ORIGIN}/v1/mailboxes/${mailboxId}`, {
      headers: { ...HEADERS, Upgrade: "websocket" },
    });
  const occupySlot = async () => {
    const response = await upgrade();

    expect(response.status).toBe(101);

    const socket = response.webSocket;
    if (!socket) {
      throw new Error("Missing follower socket");
    }
    socket.accept();
    occupied.add(socket);
  };
  await Promise.all(Array.from({ length: 20 }, occupySlot));
  const full = await upgrade();

  expect(full.status).toBe(429);

  await full.text();
};

type Follower = Awaited<ReturnType<typeof setUpFollower>>;

const expectFirstSocketRefused = async ({ mailboxId, read, receiver, refused }: Follower) => {
  receiver.start();
  await vi.waitFor(
    () => {
      expect(receiver.status).toStrictEqual({ kind: "waiting" });
      expect(refused).toHaveBeenCalledTimes(1);
    },
    { timeout: 2000 },
  );

  expect(read).toHaveBeenCalledExactlyOnceWith(mailboxId);
};

const freeSlotAndWaitForRetry = async (
  { opened, read }: Follower,
  occupied: Set<FollowerSocket>,
) => {
  const [slot] = occupied;
  slot.close(1000, "free a slot");
  occupied.delete(slot);
  // No refresh or manual reconnect. The receiver's own five-second retry must do both.
  await vi.waitFor(
    () => {
      expect(opened).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(2);
      expect(read).toHaveNthResolvedWith(2, { kind: "empty" });
    },
    { timeout: 8000 },
  );
};

const retireAndExpectPush = async ({ mailboxId, receiver, relay, token }: Follower) => {
  await expect(relay.retire(mailboxId, token)).resolves.toStrictEqual({ kind: "retired" });

  await vi.waitFor(() => {
    expect(receiver.status).toStrictEqual({ kind: "retired" });
  });
};

const releaseRelay = async (
  mf: RelayRuntime,
  follower: Follower,
  occupied: Set<FollowerSocket>,
) => {
  follower.receiver.stop();
  for (const socket of occupied) {
    socket.close();
  }
  await mf.dispose();
};

const createMailboxAndFillSlots = async (
  mf: RelayRuntime,
  follower: Follower,
  occupied: Set<FollowerSocket>,
) => {
  const { connection, mailboxId, relay, token } = follower;
  ({ origin: connection.origin } = await mf.ready);

  await expect(relay.create(mailboxId, token, "valid")).resolves.toStrictEqual({
    kind: "created",
  });

  await openFollowerSlots(mf, mailboxId, occupied);
};

const prepareFollowerRuntime = async () => {
  const store = await loadStore();
  const mf = relayTestRuntime(await relayTestModules());
  const follower = await setUpFollower(mf);
  const occupied = new Set<FollowerSocket>();
  return { follower, mf, occupied, store };
};

describe("the receiver & the relay", () => {
  it("retries a refused follower socket, rereads the mailbox, & receives a relay push", async () => {
    const { follower, mf, occupied, store } = await prepareFollowerRuntime();
    try {
      await createMailboxAndFillSlots(mf, follower, occupied);
      startFollowing(store, follower.key);
      await expectFirstSocketRefused(follower);
      await freeSlotAndWaitForRetry(follower, occupied);
      await retireAndExpectPush(follower);

      expect(follower.read).toHaveBeenCalledTimes(2);
    } finally {
      await releaseRelay(mf, follower, occupied);
    }
  });
});
