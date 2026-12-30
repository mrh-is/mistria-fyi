import { describe, expect, it, vi } from "vitest";

import { requireKind } from "#lib/test-utils/require-kind.js";
import type { Mutable } from "#lib/utils/mutable.js";

import {
  FOLLOW_PROTOCOL_VERSION,
  openFollowKey,
  pendingRetireFor,
  shareNewCode,
} from "./follow.js";
import {
  buildFollowLink,
  generateFollowKey,
  generateWriteToken,
  isFollowKey,
  parseFollowLink,
} from "./follow/codes.js";
import type { FollowKey } from "./follow/codes.js";
import { toBase64url } from "./follow/encoding.js";
import {
  EnvelopeError,
  envelopeAdditionalData,
  openEnvelope,
  sealEnvelope,
} from "./follow/envelope.js";
import { deriveFollowKeys, deriveFollowSecrets, mailboxIdFor } from "./follow/keys.js";
import { parseMailboxPush, subscribeToMailbox } from "./follow/mailbox-socket.js";
import { decodeSavePayload, encodeSavePayload } from "./follow/payload.js";
import { createRelayClient } from "./follow/relay-client.js";
import type { ReadResult, RelayClient, RetireResult } from "./follow/relay-client.js";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const fromHex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));

// Vectors computed independently with Node's `crypto.hkdfSync` & `aes-256-gcm`.
const KEY_0_TO_31 = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" as FollowKey;
const KEY_ALL_FF = "__________________________________________8" as FollowKey;

const dequeue = <Item>(queue: Item[]): Item => {
  const value = queue.shift();
  if (value === undefined) {
    throw new Error("Queue is empty");
  }
  return value;
};

const relayStub = (overrides: Partial<RelayClient> = {}): RelayClient => ({
  create: vi.fn<() => Promise<{ kind: "created" }>>(() =>
    Promise.resolve({ kind: "created" as const }),
  ),
  read: vi.fn<() => Promise<{ kind: "empty" }>>(() => Promise.resolve({ kind: "empty" as const })),
  retire: vi.fn<() => Promise<{ kind: "retired" }>>(() =>
    Promise.resolve({ kind: "retired" as const }),
  ),
  upload: vi.fn<() => Promise<{ kind: "stored" }>>(() =>
    Promise.resolve({ kind: "stored" as const }),
  ),
  ...overrides,
});

const sealedRead = async (
  key: FollowKey,
  counter: number,
  save: Uint8Array<ArrayBuffer>,
): Promise<ReadResult> => {
  const keys = await deriveFollowKeys(key);
  const plaintext = encodeSavePayload({
    header: { fileName: "game-1-autosave.sav", modified: 1_700_000_000_000, playtime: 3600 },
    save,
  });
  const envelope = await sealEnvelope(keys, { counter, version: 1 }, plaintext);
  return { counter, envelope, kind: "envelope", version: 1 };
};

describe("key derivation", () => {
  it("matches fixed HKDF-SHA-256 vectors", async () => {
    const first = await deriveFollowSecrets(KEY_0_TO_31);

    expect(toBase64url(first.mailboxId)).toBe("Um4iPaITziwZ-9gBeM0c6g");
    expect(hex(first.sealKey)).toBe(
      "56b4d77765eca7fb89211ed414b1bfe239307632a25352d001c4341d3e6eb785",
    );

    const second = await deriveFollowSecrets(KEY_ALL_FF);

    expect(toBase64url(second.mailboxId)).toBe("DVZHXiPWtICljJjUx7LEuA");
    expect(hex(second.sealKey)).toBe(
      "5000208291493289510367f5bc87892dd5ba7d1adc74f8d0ffdac7284bc549fe",
    );
  });

  it("gives the relay's 22-character mailbox ID", async () => {
    await expect(mailboxIdFor(KEY_0_TO_31)).resolves.toBe("Um4iPaITziwZ-9gBeM0c6g");
  });

  it("makes 43-character keys & write tokens from 32 random bytes", () => {
    const key = generateFollowKey();

    expect(key).toMatch(/^[\w-]{43}$/u);
    expect(isFollowKey(key)).toBe(true);
    expect(generateWriteToken()).toMatch(/^[\w-]{43}$/u);
    expect(generateFollowKey()).not.toBe(key);
  });
});

describe("the envelope", () => {
  it("authenticates the version, mailbox ID, & counter in a fixed layout", async () => {
    const keys = await deriveFollowKeys(KEY_0_TO_31);

    expect(hex(envelopeAdditionalData(keys.mailboxIdBytes, { counter: 7, version: 1 }))).toBe(
      "0001526e223da213ce2c19fbd80178cd1cea0000000000000007",
    );
  });

  it("opens a fixed AES-GCM vector", async () => {
    const keys = await deriveFollowKeys(KEY_0_TO_31);
    const envelope = fromHex("000102030405060708090a0bc073b71a2e69c5accdd7d4ef49f29c3bd422f3d58c");
    const plaintext = await openEnvelope(keys, { counter: 7, version: 1 }, envelope);

    expect(new TextDecoder().decode(plaintext)).toBe("hello");
  });

  it("round-trips with a fresh 96-bit nonce each time", async () => {
    const keys = await deriveFollowKeys(KEY_0_TO_31);
    const plaintext = new TextEncoder().encode("save bytes");
    const first = await sealEnvelope(keys, { counter: 1, version: 1 }, plaintext);
    const second = await sealEnvelope(keys, { counter: 1, version: 1 }, plaintext);

    expect(hex(first.subarray(0, 12))).not.toBe(hex(second.subarray(0, 12)));
    await expect(openEnvelope(keys, { counter: 1, version: 1 }, first)).resolves.toStrictEqual(
      plaintext,
    );
  });

  it("rejects a tampered envelope", async () => {
    const keys = await deriveFollowKeys(KEY_0_TO_31);
    const envelope = await sealEnvelope(keys, { counter: 1, version: 1 }, new Uint8Array([1, 2]));
    envelope[envelope.length - 1] ^= 1;

    await expect(openEnvelope(keys, { counter: 1, version: 1 }, envelope)).rejects.toThrow(
      EnvelopeError,
    );
  });

  it("rejects an envelope replayed under another mailbox ID, counter, or version", async () => {
    const keys = await deriveFollowKeys(KEY_0_TO_31);
    const envelope = await sealEnvelope(keys, { counter: 4, version: 1 }, new Uint8Array([1]));
    const other = await deriveFollowKeys(KEY_ALL_FF);
    // Same sealing key, another mailbox: only the additional data differs.
    const replayed = { ...keys, mailboxIdBytes: other.mailboxIdBytes };

    await expect(openEnvelope(replayed, { counter: 4, version: 1 }, envelope)).rejects.toThrow(
      EnvelopeError,
    );
    await expect(openEnvelope(keys, { counter: 5, version: 1 }, envelope)).rejects.toThrow(
      EnvelopeError,
    );
    await expect(openEnvelope(keys, { counter: 4, version: 2 }, envelope)).rejects.toThrow(
      EnvelopeError,
    );
  });

  it("carries the file name, modification time, & playtime inside the plaintext", () => {
    const payload = {
      header: { fileName: "game-1-autosave.sav", modified: 5, playtime: 12.5 },
      save: new Uint8Array([9, 8, 7]),
    };

    expect(decodeSavePayload(encodeSavePayload(payload))).toStrictEqual(payload);
    expect(() => decodeSavePayload(new Uint8Array([0, 0, 0, 9, 1]))).toThrow(EnvelopeError);
  });
});

describe("the follow link", () => {
  it("is the sync page with the key in the fragment", () => {
    expect(buildFollowLink(KEY_0_TO_31)).toBe(`https://mistria.fyi/sync#${KEY_0_TO_31}`);
    expect(buildFollowLink(KEY_0_TO_31, "https://preview.example")).toBe(
      `https://preview.example/sync#${KEY_0_TO_31}`,
    );
  });

  it.each([
    `https://mistria.fyi/sync#${KEY_0_TO_31}`,
    `mistria.fyi/sync#${KEY_0_TO_31}`,
    `  https://mistria.fyi/ja/sync#${KEY_0_TO_31}  `,
    `https://preview.example/sync/#${KEY_0_TO_31}`,
  ])("reads the key from %s", (link) => {
    expect(parseFollowLink(link)).toBe(KEY_0_TO_31);
  });

  it.each([
    "",
    "mistria.fyi/sync#k3Xq9",
    `https://mistria.fyi/data#${KEY_0_TO_31}`,
    `https://mistria.fyi/sync?x=1#${KEY_0_TO_31}`,
    `ftp://mistria.fyi/sync#${KEY_0_TO_31}`,
    // Not canonical: the last character's spare bits are set.
    "https://mistria.fyi/sync#__________________________________________9",
  ])("rejects %j", (link) => {
    expect(parseFollowLink(link)).toBeUndefined();
  });
});

const relayReply = (next: Error | Response): Promise<Response> =>
  next instanceof Error ? Promise.reject(next) : Promise.resolve(next);

describe("the relay client: wire methods & response mapping", () => {
  it("maps the wire contract's answers", async () => {
    const responses: Response[] = [
      Response.json({ state: "live" }, { status: 201 }),
      new Response(null, { status: 409 }),
      Response.json({ state: "paused", until: 99 }, { status: 503 }),
      new Response(null, { headers: { "Retry-After": "30" }, status: 429 }),
    ];
    const fetcher = vi.fn<() => Promise<Response>>(() => Promise.resolve(dequeue(responses)));
    const relay = createRelayClient("https://relay.test", fetcher);

    await expect(relay.create("id", "token", "challenge")).resolves.toStrictEqual({
      kind: "created",
    });
    await expect(relay.create("id", "token", "challenge")).resolves.toStrictEqual({
      kind: "conflict",
    });
    await expect(relay.create("id", "token", "challenge")).resolves.toStrictEqual({
      kind: "paused",
      until: 99,
    });
    await expect(relay.create("id", "token", "challenge")).resolves.toStrictEqual({
      kind: "rate-limited",
      retryAfterSeconds: 30,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://relay.test/v1/mailboxes/id",
      expect.objectContaining({
        body: JSON.stringify({ turnstile: "challenge" }),
        headers: { Authorization: "Bearer token", "Content-Type": "application/json" },
        method: "POST",
      }),
    );
  });

  it("reads an envelope, an empty mailbox, & a retired one", async () => {
    const responses: Response[] = [
      new Response(new Uint8Array([1, 2, 3]), {
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Sync-Counter": "4",
          "X-Sync-Version": "1",
        },
      }),
      Response.json({ state: "empty" }),
      Response.json({ state: "retired" }, { status: 410 }),
    ];
    const relay = createRelayClient("https://relay.test", () =>
      Promise.resolve(dequeue(responses)),
    );

    await expect(relay.read("id")).resolves.toStrictEqual({
      counter: 4,
      envelope: new Uint8Array([1, 2, 3]),
      kind: "envelope",
      version: 1,
    });
    await expect(relay.read("id")).resolves.toStrictEqual({ kind: "empty" });
    await expect(relay.read("id")).resolves.toStrictEqual({ kind: "retired" });
  });

  it("uploads with only the protocol version & counter beside the envelope", async () => {
    const envelope = new Uint8Array([1, 2, 3]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    const relay = createRelayClient("https://relay.test", fetcher);

    await expect(
      relay.upload("id", "token", { counter: 7, envelope, version: 1 }),
    ).resolves.toStrictEqual({
      kind: "stored",
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://relay.test/v1/mailboxes/id/envelope",
      expect.objectContaining({
        body: envelope,
        headers: {
          Authorization: "Bearer token",
          "Content-Type": "application/octet-stream",
          "X-Sync-Counter": "7",
          "X-Sync-Version": "1",
        },
        method: "PUT",
      }),
    );
  });

  it.each([
    [404, "retired"],
    [410, "retired"],
    [409, "conflict"],
    [413, "too-large"],
    [500, "unreachable"],
  ])("reads an upload's %i as %s", async (status, kind) => {
    const relay = createRelayClient("https://relay.test", () =>
      Promise.resolve(new Response("{}", { status })),
    );

    await expect(
      relay.upload("id", "token", { counter: 1, envelope: new Uint8Array(), version: 1 }),
    ).resolves.toStrictEqual({ kind });
  });
});

const timedOutRelay = () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const relay = createRelayClient("https://relay.test", (_url, init) => {
    signals.push(init?.signal);
    return Promise.reject(new DOMException("Timed out", "TimeoutError"));
  });
  const sealed = { counter: 1, envelope: new Uint8Array(32), version: 1 };
  return { relay, sealed, signals };
};

describe("the relay client: failures, deadlines, & independent requests", () => {
  it("counts a 410 as a confirmed retire & a network failure as unreachable", async () => {
    const responses: (Error | Response)[] = [new Response(null, { status: 410 }), new Error("x")];
    const relay = createRelayClient("https://relay.test", () => relayReply(dequeue(responses)));

    await expect(relay.retire("id", "token")).resolves.toStrictEqual({ kind: "retired" });
    await expect(relay.retire("id", "token")).resolves.toStrictEqual({ kind: "unreachable" });
  });

  it.each([401, 403])(
    "reads a %i on create or upload as a refusal, not a lost connection",
    async (status) => {
      const relay = createRelayClient("https://relay.test", () =>
        Promise.resolve(new Response(null, { status })),
      );
      const sealed = { counter: 1, envelope: new Uint8Array(32), version: 1 };

      await expect(relay.create("id", "token", "challenge")).resolves.toStrictEqual({
        kind: "refused",
      });
      await expect(relay.upload("id", "token", sealed)).resolves.toStrictEqual({ kind: "refused" });
    },
  );

  it("gives every request a deadline, & reads one that passes as unreachable", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { relay, sealed, signals } = timedOutRelay();

    const outcomes = {
      create: await relay.create("id", "token", "challenge"),
      read: await relay.read("id"),
      retire: await relay.retire("id", "token"),
      upload: await relay.upload("id", "token", sealed),
    };

    expect(outcomes).toStrictEqual({
      create: { kind: "unreachable" },
      read: { kind: "unreachable" },
      retire: { kind: "unreachable" },
      upload: { kind: "unreachable" },
    });
    expect(signals).toHaveLength(4);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(timeout.mock.calls.map(([ms]) => ms)).toStrictEqual([30_000, 30_000, 30_000, 60_000]);
  });

  it("reads an upload's unsupported-version answer, & no other 400, as a version mismatch", async () => {
    const answers = [
      Response.json({ state: "unsupported-version" }, { status: 400 }),
      Response.json({ state: "bad-request" }, { status: 400 }),
    ];
    const relay = createRelayClient("https://relay.test", () => Promise.resolve(dequeue(answers)));
    const sealed = { counter: 1, envelope: new Uint8Array(32), version: 1 };

    await expect(relay.upload("id", "token", sealed)).resolves.toStrictEqual({
      kind: "unsupported-version",
    });
    await expect(relay.upload("id", "token", sealed)).resolves.toStrictEqual({
      kind: "unreachable",
    });
  });

  it.each([401, 403, 404])(
    "counts a %i retire as refused, which retrying can't change",
    async (status) => {
      const relay = createRelayClient("https://relay.test", () =>
        Promise.resolve(new Response(null, { status })),
      );

      await expect(relay.retire("id", "token")).resolves.toStrictEqual({ kind: "refused" });
    },
  );

  it("gives each request its own answer", async () => {
    const relay = createRelayClient("https://relay.test", () =>
      Promise.resolve(new Response(null, { status: 403 })),
    );
    const first: Mutable<RetireResult> = await relay.retire("id", "token");
    first.kind = "unreachable";

    await expect(relay.retire("id", "token")).resolves.toStrictEqual({ kind: "refused" });
  });
});

describe("sharing a code", () => {
  it("creates the mailbox before the code exists", async () => {
    const create = vi.fn<RelayClient["create"]>().mockResolvedValue({ kind: "created" });
    const relay = relayStub({ create });
    const result = await shareNewCode(relay, () => Promise.resolve("challenge"));

    expect(result.kind).toBe("shared");

    const { code } = requireKind(result, "shared");

    expect(create).toHaveBeenCalledWith(await mailboxIdFor(code.key), code.token, "challenge");
  });

  it("makes a fresh key when the mailbox ID belongs to someone else", async () => {
    const create = vi
      .fn<RelayClient["create"]>()
      .mockResolvedValueOnce({ kind: "conflict" })
      .mockResolvedValueOnce({ kind: "created" });
    const result = await shareNewCode(relayStub({ create }), () => Promise.resolve("c"));

    expect(result.kind).toBe("shared");

    const [first, second] = create.mock.calls.map(([mailboxId]) => mailboxId);

    expect(first).not.toBe(second);
  });

  it("returns no code during the kill switch", async () => {
    const create = vi.fn<RelayClient["create"]>().mockResolvedValue({ kind: "paused", until: 5 });

    await expect(
      shareNewCode(relayStub({ create }), () => Promise.resolve("c")),
    ).resolves.toStrictEqual({
      kind: "paused",
      until: 5,
    });
  });

  it("returns no code when Turnstile fails", async () => {
    const create = vi.fn<RelayClient["create"]>();

    await expect(
      shareNewCode(relayStub({ create }), () => Promise.reject(new Error("no"))),
    ).resolves.toStrictEqual({ kind: "unreachable" });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("opening a code", () => {
  it("decrypts the latest save", async () => {
    const read = await sealedRead(KEY_0_TO_31, 3, new Uint8Array([4, 5]));
    const result = await openFollowKey(
      relayStub({ read: () => Promise.resolve(read) }),
      KEY_0_TO_31,
    );

    expect(result).toMatchObject({
      counter: 3,
      kind: "save",
      mailboxId: "Um4iPaITziwZ-9gBeM0c6g",
      payload: { header: { fileName: "game-1-autosave.sav" }, save: new Uint8Array([4, 5]) },
    });
  });

  it("treats an envelope from another mailbox as invalid", async () => {
    const read = await sealedRead(KEY_ALL_FF, 3, new Uint8Array([4, 5]));
    const result = await openFollowKey(
      relayStub({ read: () => Promise.resolve(read) }),
      KEY_0_TO_31,
    );

    expect(result).toStrictEqual({ kind: "invalid" });
  });

  it("passes through empty, retired, & unknown mailboxes", async () => {
    const answers: ReadResult[] = [{ kind: "empty" }, { kind: "retired" }, { kind: "absent" }];
    const relay = relayStub({ read: () => Promise.resolve(dequeue(answers)) });

    await expect(openFollowKey(relay, KEY_0_TO_31)).resolves.toStrictEqual({ kind: "empty" });
    await expect(openFollowKey(relay, KEY_0_TO_31)).resolves.toStrictEqual({ kind: "retired" });
    await expect(openFollowKey(relay, KEY_0_TO_31)).resolves.toStrictEqual({ kind: "invalid" });
  });

  it("refuses another protocol version without decrypting", async () => {
    const read = { ...(await sealedRead(KEY_0_TO_31, 1, new Uint8Array())), version: 2 };

    await expect(
      openFollowKey(relayStub({ read: () => Promise.resolve(read) }), KEY_0_TO_31),
    ).resolves.toStrictEqual({ kind: "unsupported-version", version: 2 });
    expect(FOLLOW_PROTOCOL_VERSION).toBe(1);
  });
});

describe("retiring", () => {
  it("keeps only what the relay needs, never the key", async () => {
    await expect(pendingRetireFor({ key: KEY_0_TO_31, token: "a" })).resolves.toStrictEqual({
      mailboxId: "Um4iPaITziwZ-9gBeM0c6g",
      token: "a",
    });
  });
});

describe(parseMailboxPush, () => {
  it("reads each state the relay pushes", () => {
    expect(parseMailboxPush(JSON.stringify({ state: "empty" }))).toStrictEqual({ kind: "empty" });
    expect(parseMailboxPush(JSON.stringify({ state: "retired" }))).toStrictEqual({
      kind: "retired",
    });

    const push = { counter: 3, envelope: btoa("\u0001\u0002"), state: "envelope", version: 1 };

    expect(parseMailboxPush(JSON.stringify(push))).toStrictEqual({
      counter: 3,
      envelope: Uint8Array.from([1, 2]),
      kind: "envelope",
      version: 1,
    });
  });

  it.each([
    ["binary", new ArrayBuffer(2)],
    ["not JSON", "{"],
    ["JSON null", "null"],
    ["an unknown state", JSON.stringify({ state: "party" })],
    ["no envelope", JSON.stringify({ counter: 1, state: "envelope", version: 1 })],
    [
      "a bad counter",
      JSON.stringify({ counter: 0, envelope: "AA==", state: "envelope", version: 1 }),
    ],
    [
      "a bad version",
      JSON.stringify({ counter: 1, envelope: "AA==", state: "envelope", version: "1" }),
    ],
    ["bad base64", JSON.stringify({ counter: 1, envelope: "*", state: "envelope", version: 1 })],
  ])("ignores %s", (_label, data) => {
    expect(parseMailboxPush(data)).toBeUndefined();
  });
});

const dispatchMailboxMessages = (socket: EventTarget | undefined) => {
  socket?.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ state: "empty" }) }));
  socket?.dispatchEvent(new MessageEvent("message", { data: "not a push" }));
};

describe(subscribeToMailbox, () => {
  class FakeSocket extends EventTarget {
    static last: FakeSocket | undefined;
    closed = false;
    url: string;
    constructor(url: string) {
      super();
      this.url = url;
      FakeSocket.last = this;
    }
    close() {
      this.closed = true;
    }
  }
  const Socket = FakeSocket as unknown as typeof WebSocket;

  it("connects over wss, passes pushes on, & reports a close once", () => {
    const onpush = vi.fn<() => void>();
    const onclose = vi.fn<() => void>();
    subscribeToMailbox("box", { onclose, onpush }, { Socket, origin: "https://relay.test" });
    const socket = FakeSocket.last;

    expect(socket?.url).toBe("wss://relay.test/v1/mailboxes/box");

    dispatchMailboxMessages(socket);

    expect(onpush.mock.calls).toStrictEqual([[{ kind: "empty" }]]);

    socket?.dispatchEvent(new Event("error"));
    socket?.dispatchEvent(new Event("close"));

    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("goes quiet once closed from this side", () => {
    const onpush = vi.fn<() => void>();
    const onclose = vi.fn<() => void>();
    const close = subscribeToMailbox(
      "box",
      { onclose, onpush },
      { Socket, origin: "https://relay.test" },
    );
    const socket = FakeSocket.last;
    close();

    expect(socket?.closed).toBe(true);

    socket?.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify({ state: "empty" }) }),
    );
    socket?.dispatchEvent(new Event("close"));

    expect(onpush).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });

  it("reports a socket that can't be opened as a close", async () => {
    const onclose = vi.fn<() => void>();
    // An arrow function can't be constructed, so `new` throws as a blocked socket would.
    const Refused = (() => {}) as unknown as typeof WebSocket;
    subscribeToMailbox(
      "box",
      { onclose, onpush: vi.fn<() => void>() },
      { Socket: Refused, origin: "https://relay.test" },
    );
    await Promise.resolve();

    expect(onclose).toHaveBeenCalledTimes(1);
  });
});

describe("reading a mailbox that misbehaves", () => {
  it("gives the read a time limit, so a hung fetch can't stall what's queued behind it", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    await createRelayClient("https://relay.test", fetcher).read("box");

    expect(fetcher.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports a body that fails partway as unreachable", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error("dropped"));
      },
    });
    const response = new Response(body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Sync-Counter": "1",
        "X-Sync-Version": "1",
      },
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);

    await expect(
      createRelayClient("https://relay.test", fetcher).read("box"),
    ).resolves.toStrictEqual({
      kind: "unreachable",
    });
  });
});
