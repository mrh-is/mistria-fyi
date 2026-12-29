import {
  DAY,
  HOUR,
  MAX_ENVELOPE,
  MINUTE,
  bearer,
  bodyBytes,
  control,
  failed,
  hash,
  json,
  rateLimited,
  sameSecret,
  smallJson,
} from "./shared.js";
import type { Env } from "./shared.js";
import {
  ENVELOPE_CONTENT_TYPE,
  FOLLOW_PROTOCOL_VERSION,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
} from "./wire.js";
import type { MailboxPushMessage } from "./wire.js";

interface LiveMailbox {
  counter: number;
  createdAt: number;
  digest: string;
  lastUpload: number;
  retired: false;
  tokenHash: string;
  uploadCount: number;
  uploadDay: number;
}
type MailboxMeta = { retired: true } | LiveMailbox;
/** What each follower socket carries through hibernation. */
interface SocketAttachment {
  openedAt: number;
}
const ENVELOPE_TTL = 30 * DAY;
const MAILBOX_TTL = 365 * DAY;
/** Followers one mailbox holds at once; a player's own devices fit well under it. */
const MAX_FOLLOWERS = 20;
/** A follower reconnects (& reads again) after this long, so no socket outlives it by much. */
const SOCKET_LIFETIME = 6 * HOUR;

/** SQLite-backed, one object per public mailbox ID; no schema initialization on reads. */
export class Mailbox implements DurableObject {
  protected readonly ctx: DurableObjectState;
  private readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  fetch(request: Request): Promise<Response> {
    // The Worker buffers network bodies first; only the bounded Siteverify fetch waits externally.
    // Serialization includes external awaits, so simultaneous creates cannot change ownership.
    return this.ctx.blockConcurrencyWhile(async () => {
      const meta = await this.ctx.storage.get<MailboxMeta>("meta");
      const path = new URL(request.url).pathname;
      const now = Date.now();
      const retired =
        meta?.retired === true ||
        (meta?.retired === false && now >= Math.max(meta.lastUpload, meta.createdAt) + MAILBOX_TTL);
      if (retired) {
        return json("retired", 410);
      }
      if (path === "/create") {
        return this.create(request, meta);
      }
      if (!meta) {
        return json("not-found", 404);
      }
      if (path === "/read") {
        return this.read(request, meta);
      }
      const token = bearer(request);
      if (token === undefined || !(await sameSecret(await hash(token), meta.tokenHash))) {
        return json("forbidden", 403);
      }
      if (path === "/retire") {
        await this.tombstone();
        return json("retired");
      }
      if (path === "/upload") {
        return this.upload(request, meta);
      }
      return json("not-found", 404);
    });
  }

  private async create(request: Request, existing: LiveMailbox | undefined): Promise<Response> {
    const token = bearer(request);
    if (token === undefined) {
      return json("unauthorized", 401);
    }
    const tokenHash = await hash(token);
    if (existing) {
      return (await sameSecret(tokenHash, existing.tokenHash))
        ? json("live")
        : json("conflict", 409);
    }
    const body = await smallJson(request);
    if (
      typeof body?.turnstile !== "string" ||
      body.turnstile.length === 0 ||
      body.turnstile.length > 2048
    ) {
      return json("bad-request", 400);
    }
    let result: {
      action?: string;
      "error-codes"?: string[];
      hostname?: string;
      success?: boolean;
    };
    try {
      const verified = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        body: new URLSearchParams({ response: body.turnstile, secret: this.env.TURNSTILE_SECRET }),
        method: "POST",
        signal: AbortSignal.timeout(5000),
      });
      if (!verified.ok) {
        return failed("siteverify-unreachable");
      }
      result = await verified.json();
    } catch {
      // A timeout, network error, or unreadable answer all mean Siteverify didn't answer usefully.
      return failed("siteverify-unreachable");
    }
    if (
      result["error-codes"]?.some(
        (code) => code === "invalid-input-secret" || code === "missing-input-secret",
      ) === true
    ) {
      return failed("siteverify-secret-rejected");
    }
    if (
      result.success !== true ||
      result.hostname !== this.env.TURNSTILE_HOSTNAME ||
      result.action !== "sync-create"
    ) {
      return json("forbidden", 403);
    }
    const admitted = await control(this.env).fetch("https://control/admit", {
      body: request.headers.get("X-Relay-Client"),
      method: "POST",
    });
    if (!admitted.ok) {
      return admitted;
    }
    const now = Date.now();
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("meta", {
        counter: 0,
        createdAt: now,
        digest: "",
        lastUpload: 0,
        retired: false,
        tokenHash,
        uploadCount: 0,
        uploadDay: 0,
      } satisfies LiveMailbox);
      await storage.setAlarm(now + MAILBOX_TTL);
    });
    return json("live", 201);
  }

  private async upload(request: Request, meta: LiveMailbox): Promise<Response> {
    if (request.headers.get(SYNC_VERSION_HEADER) !== String(FOLLOW_PROTOCOL_VERSION)) {
      return json("unsupported-version", 400);
    }
    const rawCounter = request.headers.get(SYNC_COUNTER_HEADER) ?? "";
    const counter = Number(rawCounter);
    if (!/^[1-9]\d{0,15}$/u.test(rawCounter) || !Number.isSafeInteger(counter)) {
      return json("bad-request", 400);
    }
    if (request.headers.get("Content-Type") !== ENVELOPE_CONTENT_TYPE) {
      return json("bad-request", 400);
    }
    if (counter < meta.counter) {
      return json("stale-counter", 409);
    }
    const now = Date.now();
    const day = Math.floor(now / DAY);
    const count = day === meta.uploadDay ? meta.uploadCount : 0;
    if (counter > meta.counter) {
      const retryAt = Math.max(meta.lastUpload + MINUTE, count >= 60 ? (day + 1) * DAY : 0);
      if (now < retryAt) {
        return rateLimited(retryAt);
      }
    }
    const bytes = await bodyBytes(request, MAX_ENVELOPE);
    if (!bytes) {
      return json("too-large", 413);
    }
    // AES-GCM's 96-bit nonce & 128-bit tag are part of the opaque body.
    if (bytes.byteLength < 28) {
      return json("bad-request", 400);
    }
    const digest = await hash(bytes);
    if (counter === meta.counter) {
      return digest === meta.digest ? json("stored") : json("counter-conflict", 409);
    }
    const next: LiveMailbox = {
      ...meta,
      counter,
      digest,
      lastUpload: now,
      uploadCount: count + 1,
      uploadDay: day,
    };
    // Close expired followers first, so no deadline is already past.
    const sockets = this.sweepSockets(now, true);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put({ envelope: bytes, meta: next });
      // Keep an earlier socket deadline; the alarm closes expired followers too.
      await storage.setAlarm(Math.min(now + ENVELOPE_TTL, sockets.next));
    });
    this.broadcast(Mailbox.envelopeMessage(next, bytes));
    return json("stored");
  }

  private async read(request: Request, meta: LiveMailbox): Promise<Response> {
    const bytes =
      Date.now() < meta.lastUpload + ENVELOPE_TTL
        ? await this.ctx.storage.get<ArrayBuffer>("envelope")
        : undefined;
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const now = Date.now();
      if (this.sweepSockets(now, true).open >= MAX_FOLLOWERS) {
        return rateLimited(now + MINUTE);
      }
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ openedAt: now } satisfies SocketAttachment);
      const deadline = now + SOCKET_LIFETIME;
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null || alarm > deadline) {
        await this.ctx.storage.setAlarm(deadline);
      }
      pair[1].send(bytes ? Mailbox.envelopeMessage(meta, bytes) : Mailbox.push({ state: "empty" }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (!bytes) {
      return json("empty");
    }
    const headers = {
      "Content-Type": ENVELOPE_CONTENT_TYPE,
      ETag: `"${meta.counter}-${meta.digest}"`,
      [SYNC_COUNTER_HEADER]: String(meta.counter),
      [SYNC_VERSION_HEADER]: String(FOLLOW_PROTOCOL_VERSION),
    };
    if (request.headers.get("If-None-Match") === headers.ETag) {
      return new Response(null, { headers, status: 304 });
    }
    return new Response(bytes, { headers });
  }

  private static push(message: MailboxPushMessage): string {
    return JSON.stringify(message);
  }

  private static envelopeMessage(meta: LiveMailbox, bytes: ArrayBuffer): string {
    // A loop avoids spreading a 256 KiB array onto the JavaScript call stack.
    let binary = "";
    for (const byte of new Uint8Array(bytes)) {
      binary += String.fromCodePoint(byte);
    }
    return Mailbox.push({
      counter: meta.counter,
      envelope: btoa(binary),
      state: "envelope",
      version: FOLLOW_PROTOCOL_VERSION,
    });
  }

  private broadcast(message: string, close = false): void {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
        if (close) {
          socket.close(1000, "retired");
        }
      } catch {
        // A disconnected follower does not block persistence or other followers.
        socket.close(1011, "reconnect");
      }
    }
  }

  /**
   * Counts follower sockets & finds the earliest lifetime deadline among them. With `close`, ends
   * the expired ones first; a socket from before attachments existed counts as expired.
   */
  private sweepSockets(now: number, close: boolean): { next: number; open: number } {
    let next = Number.POSITIVE_INFINITY;
    let open = 0;
    // A socket already closing, such as after a failed send, no longer holds a place.
    const openSockets = this.ctx
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.READY_STATE_OPEN);
    for (const socket of openSockets) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this class writes attachments, as SocketAttachment
      const attachment = socket.deserializeAttachment() as null | SocketAttachment;
      const deadline = (attachment?.openedAt ?? 0) + SOCKET_LIFETIME;
      if (close && now >= deadline) {
        try {
          socket.close(1000, "expired");
        } catch {
          // Already closing; the client reconnects either way.
        }
      } else {
        open++;
        next = Math.min(next, deadline);
      }
    }
    return { next, open };
  }

  private async tombstone(): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("meta", { retired: true });
      await storage.delete("envelope");
      await storage.deleteAlarm();
    });
    this.broadcast(Mailbox.push({ state: "retired" }), true);
  }

  alarm(): Promise<void> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const sockets = this.sweepSockets(now, true);
      const meta = await this.ctx.storage.get<MailboxMeta>("meta");
      if (!meta || meta.retired) {
        return;
      }
      const retireAt = Math.max(meta.lastUpload, meta.createdAt) + MAILBOX_TTL;
      if (now >= retireAt) {
        await this.tombstone();
      } else {
        const expiresAt = meta.lastUpload + ENVELOPE_TTL;
        // A socket deadline can wake the alarm after expiry too; announce `empty` only once.
        if (now >= expiresAt && (await this.ctx.storage.delete("envelope"))) {
          this.broadcast(Mailbox.push({ state: "empty" }));
        }
        await this.ctx.storage.setAlarm(
          Math.min(now < expiresAt ? expiresAt : retireAt, sockets.next),
        );
      }
    });
  }

  webSocketMessage(socket: WebSocket): void {
    socket.close(1008, "read-only");
  }
  webSocketClose(socket: WebSocket): void {
    socket.close(1000, "closed");
  }
  webSocketError(socket: WebSocket): void {
    socket.close(1011, "reconnect");
  }
}
