import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { Miniflare } from "miniflare";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { FOLLOW_PROTOCOL_VERSION, openFollowKey, shareNewCode } from "#lib/sync/follow.js";
import type { FollowKey } from "#lib/sync/follow/codes.js";
import { generateFollowKey, generateWriteToken } from "#lib/sync/follow/codes.js";
import { sealEnvelope } from "#lib/sync/follow/envelope.js";
import { deriveFollowKeys } from "#lib/sync/follow/keys.js";
import { encodeSavePayload } from "#lib/sync/follow/payload.js";
import type { RelayClient } from "#lib/sync/follow/relay-client.js";
import { createRelayClient } from "#lib/sync/follow/relay-client.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { hasText } from "#lib/utils/has-text.js";

import {
  TEST_ADMIN,
  TEST_ORIGIN,
  relayTestFetch,
  relayTestModules,
  relayTestRuntime,
} from "./test-runtime.js";

let mailboxId: string;
const TOKEN = "a".repeat(43);
const OTHER_TOKEN = "b".repeat(43);
const ADMIN = TEST_ADMIN;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** Room for a rate-limit test to finish. The slowest took 70 ms alone. */
const RATE_TEST_TIME = 3000;
const runtimes: Miniflare[] = [];
const directories: string[] = [];
let verifications: number;
let shared: Miniflare | undefined;
/** The running test's number, which gives it a mailbox & an IP address of its own. */
let caseIndex: number;
const testCount = { value: 0 };

// Only the local test module has this storage/clock control. Public routing never exposes it.
// It shares the Worker's isolate, & the hooks below reset or age the state its modules cache.
const testSubclass = `
import { Mailbox } from "./mailbox.js";
import { ageFailureFlush, resetFailures } from "./failures.js";
import { agePauseCheck, resetPause } from "./pause.js";
import { RelayControl } from "./relay-control.js";
let mailboxRequests = 0;
let gateRequests = 0;
let failureReports = 0;
let throwNext;
let nextReadDelay;
export class TestMailbox extends Mailbox {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/__test") {
      const action = await request.json();
      if (action.throwNext) throwNext = action.throwNext;
      if (action.nextReadDelay) nextReadDelay = action.nextReadDelay;
      if (action.age) {
        const meta = await this.ctx.storage.get("meta");
        meta.lastUpload = Date.now() - action.age;
        meta.createdAt = meta.lastUpload;
        await this.ctx.storage.put("meta", meta);
      }
      if (action.patch) {
        const meta = await this.ctx.storage.get("meta");
        await this.ctx.storage.put("meta", { ...meta, ...action.patch });
      }
      if (action.ageSockets) {
        for (const socket of this.ctx.getWebSockets()) {
          const attachment = socket.deserializeAttachment();
          socket.serializeAttachment({ openedAt: attachment.openedAt - action.ageSockets });
        }
      }
      if (action.alarm) await this.alarm();
      if (action.alarmAt) return Response.json({ alarm: await this.ctx.storage.getAlarm() });
      if (action.sockets) {
        // Count open sockets only: Miniflare takes seconds to finish a close handshake.
        const open = this.ctx.getWebSockets().filter((socket) => socket.readyState === 1);
        return Response.json({ sockets: open.length });
      }
      return Response.json(Object.fromEntries(await this.ctx.storage.list()));
    }
    mailboxRequests++;
    if (url.pathname === "/read" && nextReadDelay) {
      const delay = nextReadDelay;
      nextReadDelay = undefined;
      await scheduler.wait(delay);
    }
    if (throwNext) {
      const message = throwNext;
      throwNext = undefined;
      throw new TypeError(message);
    }
    return super.fetch(request);
  }
}
export class TestControl extends RelayControl {
  async fetch(request) {
    if (new URL(request.url).pathname === "/__test") {
      const action = await request.json();
      if (action.reset) {
        await this.ctx.storage.deleteAll();
        mailboxRequests = 0;
        gateRequests = 0;
        failureReports = 0;
        resetPause();
        throwNext = undefined;
        nextReadDelay = undefined;
        resetFailures();
      }
      if (action.pausedUntil) await this.ctx.storage.put("pausedUntil", action.pausedUntil);
      if (action.pauseCheckAge) agePauseCheck(action.pauseCheckAge);
      if (action.requests) return Response.json({ mailboxRequests, gateRequests });
      if (action.usage) await this.ctx.storage.put("usage", action.usage);
      if (action.failures) await this.ctx.storage.put("failures", action.failures);
      if (action.failureFlushAge) ageFailureFlush(action.failureFlushAge);
      if (action.failureReports) return Response.json({ failureReports });
      if (action.alarmAt) return Response.json({ alarm: await this.ctx.storage.getAlarm() });
      if (action.alarm) await this.alarm();
      return Response.json(Object.fromEntries(await this.ctx.storage.list()));
    }
    if (new URL(request.url).pathname === "/gate") gateRequests++;
    if (new URL(request.url).pathname === "/failure") failureReports++;
    return super.fetch(request);
  }
}
`;

// Each module's state is private to it, so the hooks that reset & age it go in the same module.
const failuresHooks = `
export const resetFailures = () => {
  pendingFailures.clear();
  lastFailureFlush = 0;
};
export const ageFailureFlush = (age) => {
  lastFailureFlush = Date.now() - age;
};
`;
const pauseHooks = `
export const resetPause = () => {
  pauseCheck = undefined;
};
export const agePauseCheck = (age) => {
  if (pauseCheck) pauseCheck.checkedAt = Date.now() - age;
};
`;

const modules = await relayTestModules({
  failures: failuresHooks,
  pause: pauseHooks,
  worker: testSubclass,
});

/**
 * Miniflare's rate limiter starts each count over on the clock minute, so a test that crossed into a
 * new minute would get its budget back. When this minute is about to end, waits for the next one.
 */
const leaveEndingMinute = async (): Promise<void> => {
  const remaining = MINUTE - (Date.now() % MINUTE);
  if (remaining < RATE_TEST_TIME) {
    // A timer can fire slightly early, so go a little past the minute.
    await delay(remaining + 50);
  }
};

const setUp = async () => {
  verifications = 0;
  testCount.value++;
  caseIndex = testCount.value;
  mailboxId = Buffer.alloc(16, caseIndex).toString("base64url");
  await inspectControl(runtime(), { reset: true });
  await leaveEndingMinute();
};

const stopRuntimes = async (): Promise<void> => {
  shared = undefined;
  await Promise.all(runtimes.splice(0).map((instance) => instance.dispose()));
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
};

/** The runtime every test shares, started on first use, or a new one that persists to a folder. */
const runtime = (persist?: string): Miniflare => {
  if (hasText(persist)) {
    return startRuntime(persist);
  }
  shared ??= startRuntime();
  return shared;
};

const readVerificationForm = async (verification: { text: () => Promise<string>; url: string }) => {
  expect(verification.url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");

  const form = new URLSearchParams(await verification.text());

  expect(form.get("secret")).toBe("placeholder-turnstile-secret");
  expect(form.has("remoteip")).toBe(false);

  return form;
};

const startRuntime = (persist?: string): Miniflare => {
  const mf = relayTestRuntime(modules, {
    durableObjects: {
      CONTROL: { className: "TestControl", useSQLite: true },
      MAILBOXES: { className: "TestMailbox", useSQLite: true },
    },
    outboundService: async (verification) => {
      const form = await readVerificationForm(verification);
      verifications++;
      const token = form.get("response");
      if (token === "unavailable") {
        return new Response(undefined, { status: 503 });
      }
      if (token === "invalid-input-secret" || token === "missing-input-secret") {
        return Response.json({ "error-codes": [token], success: false });
      }
      return Response.json({
        action: token === "wrong-action" ? "feedback" : "sync-create",
        hostname: token === "wrong-host" ? "attacker.test" : "mistria.fyi",
        success: token !== "invalid",
      });
    },
    resourcePersistencePath: persist,
  });
  runtimes.push(mf);
  return mf;
};

const pauseUntil = (mf: Miniflare, until: number) =>
  request(
    mf,
    { method: "PUT", route: "admin/pause" },
    { body: JSON.stringify({ until }), token: ADMIN },
  );

const status = async (pending: Promise<{ status: number }>): Promise<number> => {
  const response = await pending;
  return response.status;
};

interface RelayRoute {
  method: string;
  route: string;
}

interface RelayRequestBody {
  body?: string;
  token?: string;
}

const request = (
  mf: Miniflare,
  { method, route }: RelayRoute,
  { token, body }: RelayRequestBody = {},
) =>
  mf.dispatchFetch(`https://relay.mistria.fyi/v1/${route}`, {
    body,
    headers: {
      "CF-Connecting-IP": `192.0.2.${caseIndex}`,
      ...(hasText(token) ? { Authorization: `Bearer ${token}` } : {}),
    },
    method,
  });

interface MailboxCredentials {
  ip?: string;
  token?: string;
  turnstile?: string;
}

const create = (
  mf: Miniflare,
  id = mailboxId,
  { token = TOKEN, turnstile = "valid", ip = `192.0.2.${caseIndex}` }: MailboxCredentials = {},
) =>
  mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${id}`, {
    body: JSON.stringify({ turnstile }),
    headers: { Authorization: `Bearer ${token}`, "CF-Connecting-IP": ip },
    method: "POST",
  });

interface EnvelopeUpload {
  body?: Uint8Array<ArrayBuffer>;
  token?: string;
}

const upload = (
  mf: Miniflare,
  counter = 1,
  { token = TOKEN, body = new Uint8Array(32).fill(7) }: EnvelopeUpload = {},
) =>
  mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${mailboxId}/envelope`, {
    body,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/octet-stream",
      "X-Sync-Counter": String(counter),
      "X-Sync-Version": "1",
    },
    method: "PUT",
  });

const inspect = async (mf: Miniflare, action: Record<string, unknown> = {}) => {
  const namespace = await mf.getDurableObjectNamespace("MAILBOXES");
  const response = await namespace
    .get(namespace.idFromName(mailboxId))
    .fetch("https://internal/__test", {
      body: JSON.stringify(action),
      method: "POST",
    });
  return response.json() as Promise<Record<string, unknown>>;
};

/** Opens a follower socket the way a browser would, accepted so its messages & close arrive. */
const follow = async (mf: Miniflare) => {
  const response = await mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${mailboxId}`, {
    headers: { "CF-Connecting-IP": `192.0.2.${caseIndex}`, Upgrade: "websocket" },
  });
  response.webSocket?.accept();
  return response;
};

type FollowerSocket = NonNullable<Awaited<ReturnType<Miniflare["dispatchFetch"]>>["webSocket"]>;

/** Waits for the Worker's after-response failure counts to reach `total`. */
const failures = (mf: Miniflare, total: number) =>
  // Recording runs after the response.
  vi.waitFor(
    async () => {
      const state = (await inspectControl(mf)) as {
        failures?: Record<string, Record<string, number>>;
      };
      const counts = state.failures ?? {};
      const sum = Object.values(counts)
        .flatMap((day) => Object.values(day))
        .reduce((left, right) => left + right, 0);
      if (sum < total) {
        throw new Error(`Fewer than ${total} failures recorded`);
      }
      return counts;
    },
    { interval: 20, timeout: 2000 },
  );

/** Resolves on the socket’s next event of this type. */
const nextEvent = async (
  socket: NonNullable<Awaited<ReturnType<Miniflare["dispatchFetch"]>>["webSocket"]>,
  type: "close" | "message",
): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  socket.addEventListener(
    type,
    () => {
      resolve();
    },
    { once: true },
  );
  await promise;
};

const today = (): string => new Date().toISOString().slice(0, 10);

const controlStub = async (mf: Miniflare) => {
  const namespace = await mf.getDurableObjectNamespace("CONTROL");
  return namespace.get(namespace.idFromName("relay-control-v1"));
};

const inspectControl = async (mf: Miniflare, action: Record<string, unknown> = {}) => {
  const stub = await controlStub(mf);
  const response = await stub.fetch("https://internal/__test", {
    body: JSON.stringify(action),
    method: "POST",
  });
  return response.json() as Promise<Record<string, unknown>>;
};

const rejectMissingTokenThenCreateMailbox = async (mf: Miniflare) => {
  await expect(status(upload(mf, 1, { token: "" }))).resolves.toBe(401);
  await expect(status(create(mf))).resolves.toBe(201);
};

const verifyOwnerAndCreateRetry = async (mf: Miniflare) => {
  await expect(status(create(mf, mailboxId, { token: OTHER_TOKEN }))).resolves.toBe(409);
  await expect(status(upload(mf, 1, { token: OTHER_TOKEN }))).resolves.toBe(403);

  const calls = verifications;

  await expect(status(create(mf))).resolves.toBe(200);
  expect(verifications).toBe(calls);
};

const writeAuthorizationSiteverifyTests = () =>
  describe("write authorization & Siteverify", () => {
    it("rejects writes without the token and never lets another token claim an existing ID", async () => {
      const mf = runtime();
      await rejectMissingTokenThenCreateMailbox(mf);

      const scheduled = await inspect(mf, { alarmAt: true });

      expect(scheduled.alarm).toBeTypeOf("number");

      await verifyOwnerAndCreateRetry(mf);
    });

    it("requires successful Siteverify with the expected hostname & action", async () => {
      const mf = runtime();

      await expect(
        status(create(mf, mailboxId, { token: TOKEN, turnstile: "invalid" })),
      ).resolves.toBe(403);
      await expect(
        status(create(mf, mailboxId, { token: TOKEN, turnstile: "wrong-host" })),
      ).resolves.toBe(403);
      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(404);
      await expect(inspect(mf)).resolves.toStrictEqual({});
    });

    it("fails closed when Siteverify is unavailable or its action differs", async () => {
      const mf = runtime();

      await expect(
        status(create(mf, mailboxId, { token: TOKEN, turnstile: "wrong-action" })),
      ).resolves.toBe(403);
      await expect(
        status(create(mf, mailboxId, { token: TOKEN, turnstile: "unavailable" })),
      ).resolves.toBe(503);
      await expect(inspect(mf)).resolves.toStrictEqual({});
      await expect(failures(mf, 1)).resolves.toStrictEqual({
        [today()]: { "siteverify-unreachable": 1 },
      });
      await expect(inspectControl(mf)).resolves.not.toHaveProperty("usage");
    });
  });

const readEmptyMailboxWithoutChangingIt = async (mf: Miniflare) => {
  const before = await inspect(mf);
  const empty = await request(mf, { method: "GET", route: `mailboxes/${mailboxId}` });

  expect(empty.status).toBe(200);
  await expect(empty.json()).resolves.toStrictEqual({ state: "empty" });
  await expect(inspect(mf)).resolves.toStrictEqual(before);
};

const retireAndRefuseFurtherAccess = async (mf: Miniflare) => {
  await expect(
    status(request(mf, { method: "DELETE", route: `mailboxes/${mailboxId}` }, { token: TOKEN })),
  ).resolves.toBe(200);
  await expect(status(create(mf))).resolves.toBe(410);
  await expect(status(create(mf, mailboxId, { token: OTHER_TOKEN }))).resolves.toBe(410);
  await expect(
    status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
  ).resolves.toBe(410);
};

const verifyTombstoneAndClearedAlarm = async (mf: Miniflare) => {
  const tombstone = await inspect(mf);

  expect(tombstone).toStrictEqual({ meta: { retired: true } });
  await expect(inspect(mf, { alarmAt: true })).resolves.toStrictEqual({ alarm: null });
  await expect(inspect(mf, { alarm: true })).resolves.toStrictEqual(tombstone);
};

const verifyUploadRetriesAndOrdering = async (mf: Miniflare) => {
  const saved = await inspect(mf);

  await expect(status(upload(mf, 10))).resolves.toBe(200);
  await expect(inspect(mf)).resolves.toStrictEqual(saved);
  await expect(status(upload(mf, 9))).resolves.toBe(409);

  const changed = new Uint8Array(32).fill(8);

  await expect(status(upload(mf, 10, { body: changed, token: TOKEN }))).resolves.toBe(409);
  await expect(status(upload(mf, 11))).resolves.toBe(429);

  return saved;
};

const etagOrEmpty = (response: { headers: { get: (name: string) => null | string } }): string =>
  response.headers.get("ETag") ?? "";

const readAndVerifyStoredEnvelope = async (mf: Miniflare) => {
  const read = await request(mf, { method: "GET", route: `mailboxes/${mailboxId}` });

  expect(read.headers.get("X-Sync-Counter")).toBe("10");
  expect(read.headers.get("X-Sync-Version")).toBe("1");
  expect(new Uint8Array(await read.arrayBuffer())).toStrictEqual(new Uint8Array(32).fill(7));
  expect(read.headers.get("ETag")).toMatch(/^"10-[\da-f]{64}"$/u);

  return read;
};

const mailboxStateIdempotencyTests = () =>
  describe("mailbox state & idempotency", () => {
    it("distinguishes absent, empty, and permanently retired mailboxes", async () => {
      const mf = runtime();

      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(404);
      await expect(status(create(mf))).resolves.toBe(201);

      await readEmptyMailboxWithoutChangingIt(mf);
      await retireAndRefuseFurtherAccess(mf);
      await verifyTombstoneAndClearedAlarm(mf);
    });

    it("keeps the counter high-water mark and makes only identical retries idempotent", async () => {
      const mf = runtime();
      await create(mf);

      await expect(status(upload(mf, 10))).resolves.toBe(200);

      const saved = await verifyUploadRetriesAndOrdering(mf);
      const read = await readAndVerifyStoredEnvelope(mf);

      const cached = await mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${mailboxId}`, {
        headers: {
          "CF-Connecting-IP": `192.0.2.${caseIndex}`,
          "If-None-Match": etagOrEmpty(read),
        },
      });

      expect(cached.status).toBe(304);
      await expect(inspect(mf)).resolves.toStrictEqual(saved);
    });
  });

const pauseRelayAndRefuseWrites = async (mf: Miniflare) => {
  const paused = await request(
    mf,
    { method: "PUT", route: "admin/pause" },
    { body: "{}", token: ADMIN },
  );

  expect(paused.status).toBe(200);
  await expect(status(upload(mf, 2))).resolves.toBe(503);
  await expect(status(create(mf, "BBBBBBBBBBBBBBBBBBBBBB"))).resolves.toBe(503);
};

const verifyPausedReadAndHandshake = async (mf: Miniflare) => {
  const read = await request(mf, { method: "GET", route: `mailboxes/${mailboxId}` });

  expect(read.status).toBe(503);
  expect(read.headers.get("Retry-After")).toMatch(/^[1-9]\d*$/u);
  await expect(read.json()).resolves.toMatchObject({ state: "paused" });
  await expect(
    status(
      mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${mailboxId}`, {
        headers: { "CF-Connecting-IP": `192.0.2.${caseIndex}`, Upgrade: "websocket" },
      }),
    ),
  ).resolves.toBe(503);
};

const retireWhilePaused = async (mf: Miniflare) => {
  await expect(
    status(request(mf, { method: "DELETE", route: `mailboxes/${mailboxId}` }, { token: TOKEN })),
  ).resolves.toBe(200);
  await expect(status(create(mf))).resolves.toBe(503);
};

const verifyUnexpiredPauseCache = async (mf: Miniflare) => {
  // Another isolate's admin request pauses the relay without touching this isolate's cache.
  await inspectControl(mf, { pausedUntil: Date.now() + DAY });

  await expect(status(upload(mf))).resolves.toBe(200);

  await inspectControl(mf, { pauseCheckAge: 29_000 });

  await expect(
    status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
  ).resolves.toBe(200);
};

const refreshPauseCacheAndRefuseTraffic = async (mf: Miniflare) => {
  await inspectControl(mf, { pauseCheckAge: 30_000 });
  const read = await request(mf, { method: "GET", route: `mailboxes/${mailboxId}` });

  expect(read.status).toBe(503);
  await expect(read.json()).resolves.toMatchObject({ state: "paused" });
  await expect(status(upload(mf, 2))).resolves.toBe(503);
};

const verifyCachedPauseLiftsAfterExpiry = async (mf: Miniflare) => {
  // Lifting the pause elsewhere reaches this isolate within the same interval.
  await inspectControl(mf, { pausedUntil: Date.now() - 1 });

  await expect(
    status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
  ).resolves.toBe(503);

  await inspectControl(mf, { pauseCheckAge: 30_000 });

  await expect(
    status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
  ).resolves.toBe(200);
  await expect(inspectControl(mf, { requests: true })).resolves.toMatchObject({
    gateRequests: 3,
  });
};

const pauseChecksTests = () =>
  describe("pause checks", () => {
    it("pauses new reads, handshakes, creates, & uploads while preserving retirement, then lifts automatically", async () => {
      const mf = runtime();
      await create(mf);
      await upload(mf);

      await expect(
        status(
          request(mf, { method: "PUT", route: "admin/pause" }, { body: "{}", token: "wrong" }),
        ),
      ).resolves.toBe(403);

      await pauseRelayAndRefuseWrites(mf);
      await verifyPausedReadAndHandshake(mf);
      await retireWhilePaused(mf);

      const past = Date.now() - 1;

      await expect(status(pauseUntil(mf, past))).resolves.toBe(200);
      await expect(
        status(create(mf, mailboxId, { ip: "198.51.100.1", token: TOKEN, turnstile: "valid" })),
      ).resolves.toBe(410);
    });

    it("lets each Worker isolate trust its last pause check for 30 seconds", async () => {
      const mf = runtime();
      await create(mf);

      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(200);

      await verifyUnexpiredPauseCache(mf);
      await refreshPauseCacheAndRefuseTraffic(mf);
      await verifyCachedPauseLiftsAfterExpiry(mf);
    });
  });

const verifyEnvelopeExpiryScheduled = async (mf: Miniflare) => {
  const uploaded = (await inspect(mf)) as { meta: { lastUpload: number } };

  await expect(inspect(mf, { alarmAt: true })).resolves.toStrictEqual({
    alarm: uploaded.meta.lastUpload + 30 * DAY,
  });
};

const readExpiredEnvelopeWithoutWriting = async (mf: Miniflare) => {
  await inspect(mf, { age: 31 * DAY });
  const before = await inspect(mf);
  const empty = await request(mf, { method: "GET", route: `mailboxes/${mailboxId}` });

  await expect(empty.json()).resolves.toStrictEqual({ state: "empty" });
  await expect(inspect(mf)).resolves.toStrictEqual(before);
};

const expireEnvelopeAndVerifyTombstoneSchedule = async (mf: Miniflare) => {
  const expired = await inspect(mf, { alarm: true });

  expect(expired).not.toHaveProperty("envelope");

  const aged = expired as { meta: { lastUpload: number } };

  await expect(inspect(mf, { alarmAt: true })).resolves.toStrictEqual({
    alarm: aged.meta.lastUpload + 365 * DAY,
  });

  return expired;
};

const verifyExpiredEnvelopeCounterOrdering = async (
  mf: Miniflare,
  expired: Record<string, unknown>,
) => {
  await expect(status(upload(mf, 20))).resolves.toBe(200);
  await expect(inspect(mf)).resolves.toStrictEqual(expired);
  await expect(status(upload(mf, 19))).resolves.toBe(409);
  await expect(status(upload(mf, 21))).resolves.toBe(200);
};

const verifyOldMailboxRetiresPermanently = async (mf: Miniflare) => {
  await inspect(mf, { age: 366 * DAY });

  await expect(
    status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
  ).resolves.toBe(410);
  await expect(inspect(mf, { alarm: true })).resolves.toStrictEqual({ meta: { retired: true } });
  await expect(status(upload(mf, 22))).resolves.toBe(410);
};

const expiryProtocolLimitsTests = () =>
  describe("expiry & protocol limits", () => {
    it("deletes expired envelopes, preserves ordering, and tombstones year-old mailboxes", async () => {
      const mf = runtime();
      await create(mf);
      await upload(mf, 20);
      await verifyEnvelopeExpiryScheduled(mf);
      await readExpiredEnvelopeWithoutWriting(mf);
      const expired = await expireEnvelopeAndVerifyTombstoneSchedule(mf);
      await verifyExpiredEnvelopeCounterOrdering(mf, expired);
      await verifyOldMailboxRetiresPermanently(mf);

      await expect(status(create(mf))).resolves.toBe(410);
    });

    it("limits envelopes even without Content-Length and rejects malformed protocol metadata", async () => {
      const mf = runtime();
      await create(mf);
      const largest = new Uint8Array(256 * 1024);
      const tooLarge = new Uint8Array(256 * 1024 + 1);

      await expect(status(upload(mf, 1, { body: tooLarge, token: TOKEN }))).resolves.toBe(413);
      await expect(status(upload(mf, -1))).resolves.toBe(400);
      await expect(status(upload(mf, Number.MAX_SAFE_INTEGER + 1))).resolves.toBe(400);
      await expect(status(upload(mf, 1, { body: largest, token: TOKEN }))).resolves.toBe(200);
    });

    it("tombstones a never-uploaded mailbox a year after creation", async () => {
      const mf = runtime();
      await create(mf);
      await inspect(mf, { patch: { createdAt: Date.now() - 366 * DAY } });

      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(410);
      await expect(inspect(mf, { alarm: true })).resolves.toStrictEqual({
        meta: { retired: true },
      });
      await expect(status(create(mf))).resolves.toBe(410);
    });
  });

const verifyMinuteCapDoesNotChargeRejectedRequests = async (mf: Miniflare) => {
  const saved = await inspect(mf);
  const minuteLimited = await upload(mf, 2);

  const empty = new Uint8Array(0);

  expect(minuteLimited.status).toBe(429);
  expect(Number(minuteLimited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(Number(minuteLimited.headers.get("Retry-After"))).toBeLessThanOrEqual(60);
  // A new counter must be rejected before digesting or validating the buffered envelope.
  await expect(status(upload(mf, 2, { body: empty, token: TOKEN }))).resolves.toBe(429);
  await expect(status(upload(mf, 2, { token: OTHER_TOKEN }))).resolves.toBe(403);

  return saved;
};

const verifyDailyCapAndIdempotentRetry = async (mf: Miniflare) => {
  await inspect(mf, { patch: { lastUpload: Date.now() - 61_000 } });
  const dailyLimited = await upload(mf, 3);

  expect(dailyLimited.status).toBe(429);
  expect(Number(dailyLimited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(Number(dailyLimited.headers.get("Retry-After"))).toBeLessThanOrEqual(86_400);
  await expect(status(upload(mf, 2))).resolves.toBe(200);
};

const createAndRetryAsOwner = async (mf: Miniflare) => {
  await expect(status(create(mf))).resolves.toBe(201);
  await expect(status(create(mf))).resolves.toBe(200);
  await expect(status(create(mf))).resolves.toBe(200);
};

const verifyCreateRateLimitBeforeAdmission = async (mf: Miniflare) => {
  const before = await inspectControl(mf, { requests: true });
  const limited = await create(mf);

  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("60");
  await expect(inspectControl(mf, { requests: true })).resolves.toStrictEqual(before);
};

const verifySingletonAdmissionCount = async (mf: Miniflare) => {
  const control = (await inspectControl(mf)) as {
    usage: { clients: Record<string, number>; count: number };
  };

  expect(control.usage.count).toBe(1);
  expect(Object.keys(control.usage.clients)).toHaveLength(1);
  expect(Object.keys(control.usage.clients)[0]).toMatch(/^[\da-f]{4}$/u);
};

const verifyNoPrivateValuesPersisted = async (mf: Miniflare) => {
  const state = JSON.stringify([await inspect(mf), await inspectControl(mf)]);

  expect(state).not.toContain("192.0.2.");
  expect(state).not.toContain(TOKEN);

  return state;
};

const verifyHourlyCreationLimit = async ({
  mf,
  client,
  day,
  hour,
  stub,
}: {
  client: "cccc";
  day: number;
  hour: number;
  mf: Miniflare;
  stub: Awaited<ReturnType<typeof controlStub>>;
}) => {
  await inspectControl(mf, { usage: { clients: { [client]: 3 }, count: 10, day, hour } });

  await expect(
    status(stub.fetch("https://control/admit", { body: client, method: "POST" })),
  ).resolves.toBe(429);
};

const verifyDailyCreationLimit = async ({
  mf,
  day,
  hour,
  stub,
  client,
}: {
  client: "cccc";
  day: number;
  hour: number;
  mf: Miniflare;
  stub: Awaited<ReturnType<typeof controlStub>>;
}) => {
  await inspectControl(mf, { usage: { clients: {}, count: 199, day, hour } });

  await expect(
    status(stub.fetch("https://control/admit", { body: client, method: "POST" })),
  ).resolves.toBe(200);
  await expect(
    status(stub.fetch("https://control/admit", { body: "dddd", method: "POST" })),
  ).resolves.toBe(429);
};

const clearPreviousAdmissionBuckets = async ({
  mf,
  client,
  day,
  hour,
}: {
  client: "cccc";
  day: number;
  hour: number;
  mf: Miniflare;
}) => {
  await inspectControl(mf, {
    usage: { clients: { [client]: 1 }, count: 200, day, hour: hour - 1 },
  });

  await expect(inspectControl(mf, { alarm: true })).resolves.toStrictEqual({
    usage: { clients: {}, count: 200, day, hour },
  });
};

const uploadCreationCapsTests = () =>
  describe("upload & creation caps", () => {
    it("enforces the minute & daily upload caps without charging retries or unauthorized writes", async () => {
      const mf = runtime();
      await create(mf);
      await upload(mf);
      const saved = await verifyMinuteCapDoesNotChargeRejectedRequests(mf);

      await expect(inspect(mf)).resolves.toStrictEqual(saved);

      await inspect(mf, { patch: { lastUpload: Date.now() - 61_000, uploadCount: 59 } });

      await expect(status(upload(mf, 2))).resolves.toBe(200);

      await verifyDailyCapAndIdempotentRetry(mf);

      await inspect(mf, { patch: { uploadDay: Math.floor(Date.now() / DAY) - 1 } });

      await expect(status(upload(mf, 3))).resolves.toBe(200);
    });

    it("enforces CREATE_RATE independently of singleton admission, including same-owner retries", async () => {
      const mf = runtime();
      await createAndRetryAsOwner(mf);
      await verifyCreateRateLimitBeforeAdmission(mf);
      await verifySingletonAdmissionCount(mf);
      const state = await verifyNoPrivateValuesPersisted(mf);

      expect(state).not.toContain("placeholder");
    });

    it("enforces singleton hourly & account-wide daily creation caps and clears old handles", async () => {
      const mf = runtime();
      const stub = await controlStub(mf);
      const client = "cccc";
      const hour = Math.floor(Date.now() / 3_600_000);
      const day = Math.floor(Date.now() / DAY);
      await verifyHourlyCreationLimit({ client, day, hour, mf, stub });
      await verifyDailyCreationLimit({ client, day, hour, mf, stub });
      await clearPreviousAdmissionBuckets({ client, day, hour, mf });

      await inspectControl(mf, {
        usage: { clients: {}, count: 200, day: day - 1, hour: hour - 1 },
      });

      await expect(
        status(stub.fetch("https://control/admit", { body: client, method: "POST" })),
      ).resolves.toBe(200);
    });
  });

const getInitialIpv6BudgetBucket = async (mf: Miniflare, prefix: string) => {
  await expect(
    status(create(mf, mailboxId, { ip: `${prefix}::1`, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(201);

  const initial = (await inspectControl(mf)) as {
    usage: { clients: Record<string, number>; count: number; day: number; hour: number };
  };
  const buckets = Object.keys(initial.usage.clients);

  expect(buckets).toHaveLength(1);

  return { buckets, initial };
};

const verifyEquivalentIpv6UsesSameBucket = async ({
  mf,
  prefix,
  initial,
  buckets,
}: {
  buckets: string[];
  initial: { usage: { clients: Record<string, number>; count: number; day: number; hour: number } };
  mf: Miniflare;
  prefix: string;
}) => {
  const otherId = "BBBBBBBBBBBBBBBBBBBBBB";

  await expect(
    status(
      create(mf, otherId, { ip: `${prefix}:abcd:0:1234:ffff`, token: TOKEN, turnstile: "valid" }),
    ),
  ).resolves.toBe(201);

  const next = (await inspectControl(mf)) as typeof initial;

  expect(next.usage.clients).toStrictEqual({ [buckets[0]]: 2 });

  return next;
};

const exhaustIpv6HourlyBudget = async ({
  mf,
  next,
  buckets,
  prefix,
}: {
  buckets: string[];
  mf: Miniflare;
  next: { usage: { clients: Record<string, number>; count: number; day: number; hour: number } };
  prefix: string;
}) => {
  await inspectControl(mf, { usage: { ...next.usage, clients: { [buckets[0]]: 3 } } });
  const hourly = await create(mf, "CCCCCCCCCCCCCCCCCCCCCC", {
    ip: `${prefix}::3`,
    token: TOKEN,
    turnstile: "valid",
  });

  expect(hourly.status).toBe(429);
  expect(Number(hourly.headers.get("Retry-After"))).toBeGreaterThan(0);
};

const verifyCompressedIpv6SharesReadBudget = async (mf: Miniflare) => {
  const ip = `2001:db8:${caseIndex}::1`;

  await expect(
    status(create(mf, mailboxId, { ip, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(201);
  await expect(
    status(
      create(mf, mailboxId, {
        ip: `2001:0DB8:00${caseIndex}:0000:0:0:0:2`,
        token: TOKEN,
        turnstile: "valid",
      }),
    ),
  ).resolves.toBe(200);
  await expect(
    status(create(mf, mailboxId, { ip, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(200);
  await expect(
    status(
      create(mf, mailboxId, {
        ip: `2001:db8:${caseIndex}::ffff`,
        token: TOKEN,
        turnstile: "valid",
      }),
    ),
  ).resolves.toBe(429);
};

const verifyMappedIpv4SharesReadBudget = async (mf: Miniflare) => {
  const ipv4 = `192.0.2.${caseIndex}`;

  await expect(
    status(create(mf, mailboxId, { ip: ipv4, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(200);
  await expect(
    status(create(mf, mailboxId, { ip: `::ffff:${ipv4}`, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(200);
  await expect(
    status(create(mf, mailboxId, { ip: ipv4, token: TOKEN, turnstile: "valid" })),
  ).resolves.toBe(200);

  return status(create(mf, mailboxId, { ip: `::ffff:${ipv4}`, token: TOKEN, turnstile: "valid" }));
};

const ipAddressNormalizationTests = () =>
  describe("equivalent IP address normalization", () => {
    it("shares both creation budgets across equivalent IPv6 /64 addresses", async () => {
      const mf = runtime();
      const prefix = `2001:db8:${caseIndex}:1`;
      const { initial, buckets } = await getInitialIpv6BudgetBucket(mf, prefix);
      const next = await verifyEquivalentIpv6UsesSameBucket({ buckets, initial, mf, prefix });
      await exhaustIpv6HourlyBudget({ buckets, mf, next, prefix });

      // The fourth attempt targets an existing mailbox, so only the edge binding can reject it.
      await expect(
        status(create(mf, mailboxId, { ip: `${prefix}::4`, token: TOKEN, turnstile: "valid" })),
      ).resolves.toBe(429);
      await expect(
        status(
          create(mf, mailboxId, {
            ip: `2001:db8:${caseIndex}:2::1`,
            token: TOKEN,
            turnstile: "valid",
          }),
        ),
      ).resolves.toBe(200);
    });

    it("normalizes compressed IPv6 spellings & mapped IPv4 addresses before limiting", async () => {
      const mf = runtime();
      await verifyCompressedIpv6SharesReadBudget(mf);

      await expect(verifyMappedIpv4SharesReadBudget(mf)).resolves.toBe(429);
    });
  });

const consumePublicReadBudget = async (mf: Miniflare, prefix: string) => {
  const results = await Promise.all(
    Array.from({ length: 60 }, async (_value, index) => {
      const id = Buffer.alloc(16, index + 128).toString("base64url");
      const response = await mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${id}`, {
        headers: {
          "CF-Connecting-IP": `${prefix}::${index + 1}`,
          ...(index % 2 ? { Upgrade: "websocket" } : {}),
        },
      });
      return response.status;
    }),
  );

  expect(results).toStrictEqual(Array.from({ length: 60 }, () => 404));
};

const verifyLimitedReadsAndHandshakes = async (mf: Miniflare, prefix: string) => {
  for (const upgrade of [false, true]) {
    // oxlint-disable-next-line no-await-in-loop -- Both request variants must use the exhausted budget.
    const limited = await mf.dispatchFetch(`https://relay.mistria.fyi/v1/mailboxes/${mailboxId}`, {
      headers: {
        "CF-Connecting-IP": `${prefix}::ffff`,
        ...(upgrade ? { Upgrade: "websocket" } : {}),
      },
    });

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  }
};

const readLimitsPreflightsTests = () =>
  describe("read limits & preflights", () => {
    it("limits public reads & handshakes across mailbox IDs before any object request", async () => {
      const mf = runtime();
      const prefix = `2001:db8:${caseIndex}:abcd`;

      // One read from another address fills the pause check, so the batch below never needs it.
      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(404);

      await consumePublicReadBudget(mf, prefix);

      const before = await inspectControl(mf, { requests: true });

      expect(before).toStrictEqual({ gateRequests: 1, mailboxRequests: 61 });

      await verifyLimitedReadsAndHandshakes(mf, prefix);

      await expect(inspectControl(mf, { requests: true })).resolves.toStrictEqual(before);
      await expect(inspectControl(mf)).resolves.toStrictEqual({});
      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}` })),
      ).resolves.toBe(404);
    });

    it("caches preflights & bounds pauses to seven days without changing an existing pause", async () => {
      const mf = runtime();
      const preflight = await request(mf, { method: "OPTIONS", route: `mailboxes/${mailboxId}` });

      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("Access-Control-Max-Age")).toBe("7200");

      const until = Date.now() + 7 * DAY;

      await expect(status(pauseUntil(mf, until))).resolves.toBe(200);

      const before = await inspectControl(mf);

      await expect(status(pauseUntil(mf, until + DAY))).resolves.toBe(400);
      await expect(inspectControl(mf)).resolves.toStrictEqual(before);
    });
  });

const verifyInitialSiteverifyConfigurationFailure = async (mf: Miniflare) => {
  await expect(
    status(create(mf, mailboxId, { token: TOKEN, turnstile: "invalid-input-secret" })),
  ).resolves.toBe(503);
  await expect(failures(mf, 1)).resolves.toStrictEqual({
    [today()]: { "siteverify-secret-rejected": 1 },
  });
};

const queueRepeatedSiteverifyFailures = async (mf: Miniflare) => {
  // Leave one second in the window so the Worker runs a real timer without a ten-second test.
  await inspectControl(mf, { failureFlushAge: 9000 });

  await expect(
    status(create(mf, mailboxId, { token: TOKEN, turnstile: "missing-input-secret" })),
  ).resolves.toBe(503);
  await expect(
    status(create(mf, mailboxId, { token: TOKEN, turnstile: "unavailable" })),
  ).resolves.toBe(503);
  await expect(inspect(mf)).resolves.toStrictEqual({});
  await expect(inspectControl(mf, { failureReports: true })).resolves.toStrictEqual({
    failureReports: 1,
  });
};

const verifySiteverifyFailureBatch = async (mf: Miniflare) => {
  // Only inspection requests follow the burst. The Worker must send both counts on its own.
  await expect(failures(mf, 3)).resolves.toStrictEqual({
    [today()]: { "siteverify-secret-rejected": 2, "siteverify-unreachable": 1 },
  });
  await expect(inspectControl(mf, { failureReports: true })).resolves.toStrictEqual({
    failureReports: 2,
  });
};

const siteverifyConfigurationTests = () =>
  describe("secret configuration for Siteverify", () => {
    it("reports misconfigured Siteverify secrets as unavailable without consuming admission", async () => {
      const mf = runtime();
      await verifyInitialSiteverifyConfigurationFailure(mf);
      await queueRepeatedSiteverifyFailures(mf);
      await verifySiteverifyFailureBatch(mf);

      await expect(inspectControl(mf)).resolves.not.toHaveProperty("usage");
    });
  });

const beginSlowUploadStream = () => {
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
  });
  streamController?.enqueue(new Uint8Array(28));
  return { stream, streamController };
};

const createRaceOwners = (firstStatus: number) =>
  firstStatus === 201
    ? { loser: OTHER_TOKEN, winner: TOKEN }
    : { loser: TOKEN, winner: OTHER_TOKEN };
const startStreamingUpload = (mf: Miniflare, stream: ReadableStream<Uint8Array>) => {
  const uploading = mf.dispatchFetch(
    `https://relay.mistria.fyi/v1/mailboxes/${mailboxId}/envelope`,
    {
      body: stream,
      duplex: "half",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/octet-stream",
        "X-Sync-Counter": "1",
        "X-Sync-Version": "1",
      },
      method: "PUT",
    },
  );
  return uploading;
};

const readMailboxBeforeUploadCompletes = async (mf: Miniflare) => {
  const blocked = Promise.withResolvers<never>();
  setTimeout(() => {
    blocked.reject(new Error("Read blocked by streaming upload"));
  }, 1000);
  const read = await Promise.race([
    request(mf, { method: "GET", route: `mailboxes/${mailboxId}` }),
    blocked.promise,
  ]);
  return read;
};

const createMailboxAndStartStreaming = async (mf: Miniflare) => {
  await create(mf);
  const { stream, streamController } = beginSlowUploadStream();
  const uploading = startStreamingUpload(mf, stream);
  return { streamController, uploading };
};

const uploadLockingRacesTests = () =>
  describe("upload locking & races", () => {
    it("buffers a slow upload before entering the mailbox lock so reads can continue", async () => {
      const mf = runtime();
      const { streamController, uploading } = await createMailboxAndStartStreaming(mf);
      // `dispatchFetch` resolves after headers arrive; let the chunk reach the Worker before reading.
      await delay(50);
      try {
        const read = await readMailboxBeforeUploadCompletes(mf);

        await expect(read.json()).resolves.toStrictEqual({ state: "empty" });
        // Only the create asks the singleton; the upload & read reuse its pause check.
        await expect(inspectControl(mf, { requests: true })).resolves.toStrictEqual({
          gateRequests: 1,
          mailboxRequests: 2,
        });
      } finally {
        streamController?.close();

        await expect(status(uploading)).resolves.toBe(200);
      }
    });

    it("serializes racing creates without allowing the loser to replace ownership", async () => {
      const mf = runtime();
      const responses = await Promise.all([
        create(mf),
        create(mf, mailboxId, { token: OTHER_TOKEN }),
      ]);

      expect(
        responses.map((response) => response.status).toSorted((left, right) => left - right),
      ).toStrictEqual([201, 409]);

      const { loser, winner } = createRaceOwners(responses[0].status);

      await expect(status(upload(mf, 1, { token: loser }))).resolves.toBe(403);
      await expect(status(upload(mf, 1, { token: winner }))).resolves.toBe(200);
    });
  });

const listenForFollowerMessages = async (socket: FollowerSocket) => {
  const messages: (ArrayBuffer | string | Uint8Array)[] = [];
  socket.addEventListener("message", (event) => {
    messages.push(event.data);
    if (typeof event.data === "string" && event.data === JSON.stringify({ state: "retired" })) {
      socket.close(1000, "retired");
    }
  });
  socket.accept();
  await nextEvent(socket, "message");

  expect(JSON.parse(messages[0] as string)).toStrictEqual({ state: "empty" });

  return messages;
};

const hibernateFollowerMailbox = async (mf: Miniflare) => {
  const before = await inspect(mf);
  await mf.unsafeEvictDurableObject("", "TestMailbox", {
    name: mailboxId,
    webSockets: "hibernate",
  });

  await expect(inspect(mf)).resolves.toStrictEqual(before);
};

const uploadAndReadFollowerMessage = async (
  socket: FollowerSocket,
  mf: Miniflare,
  messages: (ArrayBuffer | string | Uint8Array)[],
) => {
  const next = nextEvent(socket, "message");
  await upload(mf);
  await next;

  expect(JSON.parse(messages[1] as string)).toMatchObject({
    counter: 1,
    state: "envelope",
    version: 1,
  });
};
const retireAndWaitForFollowerClose = async (socket: FollowerSocket, mf: Miniflare) => {
  const closed = nextEvent(socket, "close");
  await request(mf, { method: "DELETE", route: `mailboxes/${mailboxId}` }, { token: TOKEN });
  await closed;
};

const routeCredentialsSocketDeliveryTests = () =>
  describe("route credentials & socket delivery", () => {
    it("refuses unsupported versions & spoofed query credentials without changing the mailbox", async () => {
      const mf = runtime();
      await create(mf);
      const before = await inspect(mf);
      const response = await mf.dispatchFetch(
        `https://relay.mistria.fyi/v1/mailboxes/${mailboxId}/envelope`,
        {
          body: new Uint8Array(32),
          headers: {
            Authorization: `Bearer ${TOKEN}`,
            "Content-Type": "application/octet-stream",
            "X-Sync-Counter": "1",
            "X-Sync-Version": "2",
          },
          method: "PUT",
        },
      );

      expect(response.status).toBe(400);
      await expect(
        status(request(mf, { method: "GET", route: `mailboxes/${mailboxId}?token=${TOKEN}` })),
      ).resolves.toBe(400);
      await expect(
        status(request(mf, { method: "POST", route: "admin/pause" }, { body: "{}", token: ADMIN })),
      ).resolves.toBe(404);
      await expect(inspect(mf)).resolves.toStrictEqual(before);
    });

    it("pushes envelopes over a hibernating read-only WebSocket & closes it on retire", async () => {
      const mf = runtime();
      await create(mf);
      const response = await mf.dispatchFetch(
        `https://relay.mistria.fyi/v1/mailboxes/${mailboxId}`,
        {
          headers: { "CF-Connecting-IP": `192.0.2.${caseIndex}`, Upgrade: "websocket" },
        },
      );

      expect(response.status).toBe(101);

      expect(response.webSocket).not.toBeNull();

      const socket = requireFixture(response.webSocket, "Missing WebSocket");
      const messages = await listenForFollowerMessages(socket);
      await hibernateFollowerMailbox(mf);
      await uploadAndReadFollowerMessage(socket, mf, messages);
      await retireAndWaitForFollowerClose(socket, mf);
    });
  });

const openFollowerSocketsToCapacity = async (mf: Miniflare) => {
  const sockets: FollowerSocket[] = [];
  for (let index = 0; index < 20; index++) {
    // oxlint-disable-next-line no-await-in-loop -- Each handshake must count the previous ones.
    const response = await follow(mf);

    expect(response.status).toBe(101);

    if (response.webSocket) {
      sockets.push(response.webSocket);
    }
  }
  return sockets;
};

const ageSocketsAndAdmitFollower = async (mf: Miniflare) => {
  // The next handshake ends expired sockets before counting, even before the alarm runs.
  await inspect(mf, { ageSockets: 6 * HOUR });
  const admitted = await follow(mf);

  expect(admitted.status).toBe(101);
  await expect(inspect(mf, { sockets: true })).resolves.toStrictEqual({ sockets: 1 });

  return admitted;
};

const verifyFollowerAlarmSurvivesUpload = async (mf: Miniflare, before: number) => {
  const { alarm } = (await inspect(mf, { alarmAt: true })) as { alarm: number };

  expect(alarm).toBeGreaterThanOrEqual(before + 6 * HOUR);
  expect(alarm).toBeLessThanOrEqual(Date.now() + 6 * HOUR);
  // An upload's 30-day alarm doesn't push the socket deadline back.
  await expect(status(upload(mf))).resolves.toBe(200);
  await expect(inspect(mf, { alarmAt: true })).resolves.toStrictEqual({ alarm });
};

const expireFollowerAndVerifyEnvelopeSurvives = async (mf: Miniflare) => {
  await inspect(mf, { ageSockets: 6 * HOUR });
  const saved = await inspect(mf, { alarm: true });

  expect(saved).toHaveProperty("envelope");
  await expect(inspect(mf, { sockets: true })).resolves.toStrictEqual({ sockets: 0 });

  const uploaded = saved as { meta: { lastUpload: number } };

  await expect(inspect(mf, { alarmAt: true })).resolves.toStrictEqual({
    alarm: uploaded.meta.lastUpload + 30 * DAY,
  });
};

const socketCapsExpiryTests = () =>
  describe("socket caps & expiry", () => {
    it("refuses a 21st follower socket until an expired one makes room", async () => {
      const mf = runtime();
      await create(mf);
      const sockets = await openFollowerSocketsToCapacity(mf);
      const refused = await follow(mf);

      expect(refused.status).toBe(429);
      expect(refused.headers.get("Retry-After")).toBe("60");
      await expect(inspect(mf, { sockets: true })).resolves.toStrictEqual({ sockets: 20 });

      const admitted = await ageSocketsAndAdmitFollower(mf);

      for (const socket of [...sockets, admitted.webSocket]) {
        socket?.close();
      }
    });

    it("closes a follower socket after six hours through the mailbox alarm", async () => {
      const mf = runtime();
      await create(mf);
      const before = Date.now();
      const response = await follow(mf);
      requireFixture(response.webSocket, "Missing WebSocket");
      await verifyFollowerAlarmSurvivesUpload(mf, before);
      await expireFollowerAndVerifyEnvelopeSurvives(mf);

      // The follower's retry gets a fresh socket with the latest envelope.
      const again = await follow(mf);

      expect(again.status).toBe(101);

      again.webSocket?.close();
    });
  });

const injectMailboxFailure = async (mf: Miniflare) => {
  await create(mf);
  const secret = `leak ${TOKEN} 192.0.2.${caseIndex} ${mailboxId}`;
  await inspect(mf, { throwNext: secret });
  const response = await upload(mf);
  return response;
};

const rejectUnrecognizedFailureReports = async (
  stub: Awaited<ReturnType<typeof controlStub>>,
  mf: Miniflare,
) => {
  for (const body of [
    "free text",
    "{}",
    JSON.stringify({ "free text": 1 }),
    JSON.stringify({ "code-error": 0 }),
    JSON.stringify({ "code-error": 1.5 }),
    JSON.stringify({ "code-error": "1" }),
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- Each refusal must leave storage untouched.
    await expect(
      status(stub.fetch("https://control/failure", { body, method: "POST" })),
    ).resolves.toBe(400);
  }

  await expect(inspectControl(mf)).resolves.toStrictEqual({});
};

const seedOldFailureCounts = async (
  mf: Miniflare,
  stub: Awaited<ReturnType<typeof controlStub>>,
) => {
  const old = new Date(Date.now() - 14 * DAY).toISOString().slice(0, 10);
  const kept = new Date(Date.now() - 13 * DAY).toISOString().slice(0, 10);
  const state = (await inspectControl(mf)) as { failures: Record<string, unknown> };
  await stub.fetch("https://internal/__test", {
    body: JSON.stringify({
      failures: {
        ...state.failures,
        [kept]: { "object-transient": 2 },
        [old]: { "code-error": 9 },
      },
    }),
    method: "POST",
  });
  return kept;
};

const verifyFailureReportAuthorization = async (mf: Miniflare, kept: string) => {
  await expect(
    status(request(mf, { method: "GET", route: "admin/failures" }, { token: "wrong" })),
  ).resolves.toBe(403);
  await expect(status(request(mf, { method: "GET", route: "admin/failures" }))).resolves.toBe(403);

  const read = await request(mf, { method: "GET", route: "admin/failures" }, { token: ADMIN });

  expect(read.status).toBe(200);
  await expect(read.json()).resolves.toStrictEqual({
    failures: { [kept]: { "object-transient": 2 }, [today()]: { "code-error": 1 } },
  });
};

const failureReportingTests = () =>
  describe("failure reporting", () => {
    it("counts an exception by kind without recording its message or the request", async () => {
      const mf = runtime();
      const response = await injectMailboxFailure(mf);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toStrictEqual({ state: "unavailable" });
      expect(response.headers.has("X-Relay-Failure")).toBe(false);
      await expect(failures(mf, 1)).resolves.toStrictEqual({ [today()]: { "code-error": 1 } });

      const recorded = JSON.stringify(await inspectControl(mf));
      for (const fragment of ["leak", TOKEN, "192.0.2.", mailboxId]) {
        expect(recorded).not.toContain(fragment);
      }
    });

    it("serves the failure counts only to the admin & refuses kinds off the allowlist", async () => {
      const mf = runtime();
      const stub = await controlStub(mf);
      await rejectUnrecognizedFailureReports(stub, mf);

      const report = { body: JSON.stringify({ "code-error": 1 }), method: "POST" };

      await expect(status(stub.fetch("https://control/failure", report))).resolves.toBe(204);
      // Counting schedules the alarm that drops today's counts once they leave the window.
      await expect(inspectControl(mf, { alarmAt: true })).resolves.toStrictEqual({
        alarm: Date.parse(today()) + 14 * DAY,
      });

      const kept = await seedOldFailureCounts(mf, stub);
      await verifyFailureReportAuthorization(mf, kept);

      // The control alarm drops expired days without waiting for a failure or a read.
      await expect(inspectControl(mf, { alarm: true })).resolves.toStrictEqual({
        failures: { [kept]: { "object-transient": 2 }, [today()]: { "code-error": 1 } },
      });
    });
  });

const createPersistedMailboxAndEvict = async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "mistria-relay-"));
  directories.push(directory);
  const first = runtime(directory);
  await create(first);
  await upload(first, 30);
  await first.unsafeEvictDurableObject("", "TestMailbox", { name: mailboxId });

  await expect(status(upload(first, 29))).resolves.toBe(409);

  return { directory, first };
};

const restartPersistedMailboxAndCheckCounter = async (first: Miniflare, directory: string) => {
  await first.dispose();
  runtimes.splice(runtimes.indexOf(first), 1);
  const second = runtime(directory);

  await expect(status(upload(second, 29))).resolves.toBe(409);

  return second;
};

const storageAcrossRestartsTests = () =>
  describe("storage across restarts", () => {
    it("survives eviction & a runtime restart with the same SQLite storage", async () => {
      const { directory, first } = await createPersistedMailboxAndEvict();
      const second = await restartPersistedMailboxAndCheckCounter(first, directory);

      const saved = await request(second, { method: "GET", route: `mailboxes/${mailboxId}` });

      expect(saved.headers.get("X-Sync-Counter")).toBe("30");

      await request(
        second,
        { method: "DELETE", route: `mailboxes/${mailboxId}` },
        { token: TOKEN },
      );
      await second.unsafeEvictDurableObject("", "TestMailbox", { name: mailboxId });

      await expect(status(create(second))).resolves.toBe(410);
    });
  });

const integrationClient = () =>
  createRelayClient(TEST_ORIGIN, relayTestFetch(runtime(), `192.0.2.${caseIndex}`));

const save = new Uint8Array([1, 2, 3, 4, 5]);

const sealed = async (key: Parameters<typeof deriveFollowKeys>[0], counter = 1) => {
  const version = FOLLOW_PROTOCOL_VERSION;
  const header = { fileName: "game-1-autosave.sav", modified: 1000 };
  const envelope = await sealEnvelope(
    await deriveFollowKeys(key),
    { counter, version },
    encodeSavePayload({ header, save }),
  );
  return { counter, envelope, version };
};
const verifySharedMailboxStartsEmptyAndAcceptsSave = async ({
  relay,
  key,
  id,
  token,
}: {
  id: string;
  key: FollowKey;
  relay: RelayClient;
  token: string;
}) => {
  await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "empty" });
  await expect(relay.upload(id, token, await sealed(key))).resolves.toStrictEqual({
    kind: "stored",
  });
};

const verifySharedMailboxRetirement = async ({
  relay,
  id,
  token,
  key,
}: {
  id: string;
  key: FollowKey;
  relay: RelayClient;
  token: string;
}) => {
  await expect(relay.retire(id, token)).resolves.toStrictEqual({ kind: "retired" });
  await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "retired" });
  await expect(relay.upload(id, token, await sealed(key, 2))).resolves.toStrictEqual({
    kind: "retired",
  });
};

const encryptedSaveRoundTripTests = () =>
  describe("encrypted save round trip", () => {
    it("creates a mailbox, uploads a sealed save, reads it back, opens it, & retires it", async () => {
      const relay = integrationClient();
      const share = await shareNewCode(relay, () => Promise.resolve("valid"));
      const { key, token } = requireKind(share, "shared").code;
      const { mailboxId: id } = await deriveFollowKeys(key);
      await verifySharedMailboxStartsEmptyAndAcceptsSave({ id, key, relay, token });

      const opened = requireKind(await openFollowKey(relay, key), "save");

      expect(opened).toMatchObject({ counter: 1, mailboxId: id });
      expect(opened.payload.save).toStrictEqual(save);
      expect(opened.payload.header.fileName).toBe("game-1-autosave.sav");

      await verifySharedMailboxRetirement({ id, key, relay, token });
    });
  });

const createAndReadEmptyRelay = async (relay: RelayClient, id: string, key: FollowKey) => {
  await expect(relay.create(id, generateWriteToken(), "valid")).resolves.toStrictEqual({
    kind: "created",
  });
  await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "empty" });
};

const verifyClientUsesCachedPauseState = async (
  mf: Miniflare,
  relay: RelayClient,
  key: FollowKey,
) => {
  const until = Date.now() + HOUR;
  await inspectControl(mf, { pausedUntil: until });

  await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "empty" });

  return until;
};

const turnstilePauseRetryHandlingTests = () =>
  describe("refusals from Turnstile, pauses, & rate limits", () => {
    it("reports a failed Turnstile check as a refusal", async () => {
      const relay = integrationClient();
      const { mailboxId: id } = await deriveFollowKeys(generateFollowKey());

      await expect(relay.create(id, generateWriteToken(), "invalid")).resolves.toStrictEqual({
        kind: "refused",
      });
      await expect(shareNewCode(relay, () => Promise.resolve("invalid"))).resolves.toStrictEqual({
        kind: "refused",
      });
    });

    it("reports a pause after the Worker's cached check expires", async () => {
      const mf = runtime();
      const relay = integrationClient();
      const key = generateFollowKey();
      const { mailboxId: id } = await deriveFollowKeys(key);
      await createAndReadEmptyRelay(relay, id, key);
      const until = await verifyClientUsesCachedPauseState(mf, relay, key);

      await inspectControl(mf, { pauseCheckAge: 30_000 });

      await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "paused", until });
    });

    it("reports a 429 with the relay's retry delay", async () => {
      const relay = integrationClient();
      const { mailboxId: id } = await deriveFollowKeys(generateFollowKey());
      const token = generateWriteToken();
      for (let attempt = 0; attempt < 3; attempt++) {
        // oxlint-disable-next-line no-await-in-loop -- Fill the same address's creation budget.
        await expect(relay.create(id, token, "valid")).resolves.toStrictEqual({ kind: "created" });
      }

      await expect(relay.create(id, token, "valid")).resolves.toStrictEqual({
        kind: "rate-limited",
        retryAfterSeconds: 60,
      });
    });
  });

const expireStartedRelayRead = async (
  relay: RelayClient,
  mf: Miniflare,
  mailboxRequests: unknown,
) => {
  const deadline = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  const reading = relay.read(mailboxId);
  await vi.waitFor(async () => {
    await expect(inspectControl(mf, { requests: true })).resolves.toMatchObject({
      mailboxRequests: Number(mailboxRequests) + 1,
    });
  });
  deadline.abort(new DOMException("Read deadline expired", "TimeoutError"));
  return { reading };
};

const timeoutsWriteRefusalsTests = () =>
  describe("timeouts & write refusals", () => {
    it("reports an in-flight relay read as unreachable when its deadline expires", async () => {
      const mf = runtime();
      const relay = integrationClient();

      await expect(relay.create(mailboxId, generateWriteToken(), "valid")).resolves.toStrictEqual({
        kind: "created",
      });

      const { mailboxRequests } = await inspectControl(mf, { requests: true });
      await inspect(mf, { nextReadDelay: 2000 });
      const { reading } = await expireStartedRelayRead(relay, mf, mailboxRequests);

      await expect(reading).resolves.toStrictEqual({ kind: "unreachable" });
      await expect(relay.read(mailboxId)).resolves.toStrictEqual({ kind: "empty" });
    });

    it("reports a wrong token as a refusal on upload & retire", async () => {
      const relay = integrationClient();
      const key = generateFollowKey();
      const { mailboxId: id } = await deriveFollowKeys(key);

      await expect(relay.create(id, generateWriteToken(), "valid")).resolves.toStrictEqual({
        kind: "created",
      });

      const stranger = generateWriteToken();

      await expect(relay.upload(id, stranger, await sealed(key))).resolves.toStrictEqual({
        kind: "refused",
      });
      await expect(relay.retire(id, stranger)).resolves.toStrictEqual({ kind: "refused" });
    });

    it("reports a malformed token as a refusal", async () => {
      const relay = integrationClient();
      const key = generateFollowKey();
      const { mailboxId: id } = await deriveFollowKeys(key);

      await expect(relay.upload(id, "short", await sealed(key))).resolves.toStrictEqual({
        kind: "refused",
      });
    });
  });

const verifyUncreatedMailboxIsInvalid = async ({
  relay,
  key,
  id,
  token,
}: {
  id: string;
  key: FollowKey;
  relay: RelayClient;
  token: string;
}) => {
  await expect(openFollowKey(relay, key)).resolves.toStrictEqual({ kind: "invalid" });
  await expect(relay.upload(id, token, await sealed(key))).resolves.toStrictEqual({
    kind: "retired",
  });
};

const versionsLimitsMissingMailboxesTests = () =>
  describe("versions, limits, & missing mailboxes", () => {
    it("reports a protocol the relay doesn't speak as a version mismatch", async () => {
      const relay = integrationClient();
      const key = generateFollowKey();
      const token = generateWriteToken();
      const { mailboxId: id } = await deriveFollowKeys(key);
      await relay.create(id, token, "valid");
      const envelope = await sealed(key);

      await expect(relay.upload(id, token, { ...envelope, version: 2 })).resolves.toStrictEqual({
        kind: "unsupported-version",
      });
    });

    it("reports a stale counter, a too-large envelope, & a mailbox that never existed", async () => {
      const relay = integrationClient();
      const key = generateFollowKey();
      const token = generateWriteToken();
      const { mailboxId: id } = await deriveFollowKeys(key);
      await verifyUncreatedMailboxIsInvalid({ id, key, relay, token });

      await relay.create(id, token, "valid");

      await expect(relay.upload(id, token, await sealed(key, 5))).resolves.toStrictEqual({
        kind: "stored",
      });
      await expect(relay.upload(id, token, await sealed(key, 4))).resolves.toStrictEqual({
        kind: "conflict",
      });

      const tooLarge = { counter: 6, envelope: new Uint8Array(256 * 1024 + 1), version: 1 };

      await expect(relay.upload(id, token, tooLarge)).resolves.toStrictEqual({ kind: "too-large" });
    });
  });

describe("sync relay in the local Workers runtime", () => {
  beforeEach(setUp);

  // oxlint-disable-next-line vitest/no-hooks -- these tests share one Miniflare runtime, which takes too long to start for each
  afterAll(stopRuntimes);

  describe("mailbox lifecycle", () => {
    void writeAuthorizationSiteverifyTests();
    void mailboxStateIdempotencyTests();
    void pauseChecksTests();
    void expiryProtocolLimitsTests();
    void uploadCreationCapsTests();
  });

  describe("admission & delivery", () => {
    void ipAddressNormalizationTests();
    void readLimitsPreflightsTests();
    void siteverifyConfigurationTests();
    void uploadLockingRacesTests();
    void routeCredentialsSocketDeliveryTests();
    void socketCapsExpiryTests();
    void failureReportingTests();
    void storageAcrossRestartsTests();
  });
});

describe("the app's relay client against the real worker", () => {
  beforeEach(setUp);

  // oxlint-disable-next-line vitest/no-hooks -- these tests share one Miniflare runtime, which takes too long to start for each
  afterAll(stopRuntimes);

  void encryptedSaveRoundTripTests();
  void turnstilePauseRetryHandlingTests();
  void timeoutsWriteRefusalsTests();
  void versionsLimitsMissingMailboxesTests();
});
