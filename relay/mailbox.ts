import {
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_CONTENT_TOO_LARGE,
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_GONE,
  HTTP_NOT_FOUND,
  HTTP_UNAUTHORIZED,
} from "./http-status.js";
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
const ENVELOPE_TTL_DAYS = 30;
const ENVELOPE_TTL = ENVELOPE_TTL_DAYS * DAY;
const MAILBOX_TTL_DAYS = 365;
const MAILBOX_TTL = MAILBOX_TTL_DAYS * DAY;
/** Followers one mailbox holds at once; a player's own devices fit well under it. */
const MAX_FOLLOWERS = 20;
/** A follower reconnects (& reads again) after this long, so no socket outlives it by much. */
const SOCKET_LIFETIME_HOURS = 6;
const SOCKET_LIFETIME = SOCKET_LIFETIME_HOURS * HOUR;
/** The longest token Turnstile issues. */
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 5000;
const MAX_UPLOADS_PER_DAY = 60;
/** AES-GCM's 96-bit nonce & 128-bit tag, which every sealed envelope holds. */
const MIN_ENVELOPE_BYTES = 28;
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

/** When a mailbox nobody uploads to expires. */
const retiresAt = ({ createdAt, lastUpload }: LiveMailbox): number =>
  Math.max(lastUpload, createdAt) + MAILBOX_TTL;

interface SiteverifyResult {
  action?: string;
  "error-codes"?: string[];
  hostname?: string;
  success?: boolean;
}

/** Siteverify's answer, or `undefined` when it doesn't answer usefully. */
const siteverify = async (
  response: string,
  secret: string,
): Promise<SiteverifyResult | undefined> => {
  try {
    const verified = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      body: new URLSearchParams({ response, secret }),
      method: "POST",
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    return verified.ok ? await verified.json() : undefined;
  } catch {
    // A timeout, network error, or unreadable answer all mean the same thing here.
    return undefined;
  }
};

/** The counter an upload names, or the refusal of a request the protocol doesn't allow. */
const uploadCounter = (request: Request): number | Response => {
  if (request.headers.get(SYNC_VERSION_HEADER) !== String(FOLLOW_PROTOCOL_VERSION)) {
    return json("unsupported-version", HTTP_BAD_REQUEST);
  }
  const rawCounter = request.headers.get(SYNC_COUNTER_HEADER) ?? "";
  const counter = Number(rawCounter);
  if (!/^[1-9]\d{0,15}$/u.test(rawCounter) || !Number.isSafeInteger(counter)) {
    return json("bad-request", HTTP_BAD_REQUEST);
  }
  return request.headers.get("Content-Type") === ENVELOPE_CONTENT_TYPE
    ? counter
    : json("bad-request", HTTP_BAD_REQUEST);
};

const uploadsToday = ({ uploadCount, uploadDay }: LiveMailbox, now: number): number =>
  Math.floor(now / DAY) === uploadDay ? uploadCount : 0;

/** Refuses an old counter, or a new one over the minute or daily cap. A retry is always let in. */
const refuseCounter = (counter: number, meta: LiveMailbox, now: number): Response | undefined => {
  if (counter < meta.counter) {
    return json("stale-counter", HTTP_CONFLICT);
  }
  if (counter === meta.counter) {
    return undefined;
  }
  const nextDay = (Math.floor(now / DAY) + 1) * DAY;
  const retryAt = Math.max(
    meta.lastUpload + MINUTE,
    uploadsToday(meta, now) >= MAX_UPLOADS_PER_DAY ? nextDay : 0,
  );
  return now < retryAt ? rateLimited(retryAt) : undefined;
};

interface EnvelopeUpload {
  counter: number;
  now: number;
}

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
    return this.ctx.blockConcurrencyWhile(() => this.handle(request));
  }

  private async handle(request: Request): Promise<Response> {
    const meta = await this.ctx.storage.get<MailboxMeta>("meta");
    if (meta && (meta.retired || Date.now() >= retiresAt(meta))) {
      return json("retired", HTTP_GONE);
    }
    const path = new URL(request.url).pathname;
    if (path === "/create") {
      return this.create(request, meta);
    }
    if (!meta) {
      return json("not-found", HTTP_NOT_FOUND);
    }
    return path === "/read" ? this.read(request, meta) : this.write(path, request, meta);
  }

  /** The actions only the mailbox's owner can take. */
  private async write(path: string, request: Request, meta: LiveMailbox): Promise<Response> {
    const token = bearer(request);
    if (token === undefined || !(await sameSecret(await hash(token), meta.tokenHash))) {
      return json("forbidden", HTTP_FORBIDDEN);
    }
    if (path === "/retire") {
      await this.tombstone();
      return json("retired");
    }
    return path === "/upload" ? this.upload(request, meta) : json("not-found", HTTP_NOT_FOUND);
  }

  private async create(request: Request, existing: LiveMailbox | undefined): Promise<Response> {
    const token = bearer(request);
    if (token === undefined) {
      return json("unauthorized", HTTP_UNAUTHORIZED);
    }
    const tokenHash = await hash(token);
    if (existing) {
      return (await sameSecret(tokenHash, existing.tokenHash))
        ? json("live")
        : json("conflict", HTTP_CONFLICT);
    }
    const refusal =
      (await this.checkTurnstile(await smallJson(request))) ??
      (await this.checkAdmission(request.headers.get("X-Relay-Client")));
    return refusal ?? this.start(tokenHash);
  }

  /** Refuses a create whose Turnstile token is missing, malformed, or rejected. */
  private async checkTurnstile(
    body: Record<string, unknown> | undefined,
  ): Promise<Response | undefined> {
    const token = body?.turnstile;
    if (
      typeof token !== "string" ||
      token.length === 0 ||
      token.length > MAX_TURNSTILE_TOKEN_LENGTH
    ) {
      return json("bad-request", HTTP_BAD_REQUEST);
    }
    const result = await siteverify(token, this.env.TURNSTILE_SECRET);
    if (result === undefined) {
      return failed("siteverify-unreachable");
    }
    if (
      result["error-codes"]?.some(
        (code) => code === "invalid-input-secret" || code === "missing-input-secret",
      ) === true
    ) {
      return failed("siteverify-secret-rejected");
    }
    return result.success === true &&
      result.hostname === this.env.TURNSTILE_HOSTNAME &&
      result.action === "sync-create"
      ? undefined
      : json("forbidden", HTTP_FORBIDDEN);
  }

  /** Refuses a create over the client's or the account's cap. */
  private async checkAdmission(client: null | string): Promise<Response | undefined> {
    const admitted = await control(this.env).fetch("https://control/admit", {
      body: client,
      method: "POST",
    });
    return admitted.ok ? undefined : admitted;
  }

  private async start(tokenHash: string): Promise<Response> {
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
    return json("live", HTTP_CREATED);
  }

  private async upload(request: Request, meta: LiveMailbox, now = Date.now()): Promise<Response> {
    const counter = uploadCounter(request);
    if (typeof counter !== "number") {
      return counter;
    }
    const refusal = refuseCounter(counter, meta, now);
    if (refusal) {
      return refusal;
    }
    const bytes = await bodyBytes(request, MAX_ENVELOPE);
    if (!bytes) {
      return json("too-large", HTTP_CONTENT_TOO_LARGE);
    }
    return bytes.byteLength < MIN_ENVELOPE_BYTES
      ? json("bad-request", HTTP_BAD_REQUEST)
      : this.store(bytes, meta, { counter, now });
  }

  /** Stores & announces a new envelope; the same counter only confirms the same envelope. */
  private async store(
    bytes: ArrayBuffer,
    meta: LiveMailbox,
    { counter, now }: EnvelopeUpload,
  ): Promise<Response> {
    const digest = await hash(bytes);
    if (counter === meta.counter) {
      return digest === meta.digest ? json("stored") : json("counter-conflict", HTTP_CONFLICT);
    }
    const next: LiveMailbox = {
      ...meta,
      counter,
      digest,
      lastUpload: now,
      uploadCount: uploadsToday(meta, now) + 1,
      uploadDay: Math.floor(now / DAY),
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
      return this.follow(() =>
        bytes ? Mailbox.envelopeMessage(meta, bytes) : Mailbox.push({ state: "empty" }),
      );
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
    return request.headers.get("If-None-Match") === headers.ETag
      ? new Response(undefined, { headers, status: 304 })
      : new Response(bytes, { headers });
  }

  /**
   * Opens a follower's socket & greets it with the mailbox's current state. The greeting is built
   * only for an accepted follower, because encoding an envelope is costly.
   */
  private async follow(greeting: () => string): Promise<Response> {
    const now = Date.now();
    if (this.sweepSockets(now, true).open >= MAX_FOLLOWERS) {
      return rateLimited(now + MINUTE);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ openedAt: now } satisfies SocketAttachment);
    await this.alarmBy(now + SOCKET_LIFETIME);
    server.send(greeting());
    return new Response(undefined, { status: 101, webSocket: client });
  }

  /** Moves the alarm up to `deadline`, unless it's already due sooner. */
  private async alarmBy(deadline: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > deadline) {
      await this.ctx.storage.setAlarm(deadline);
    }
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
          socket.close(CLOSE_NORMAL, "retired");
        }
      } catch {
        // A disconnected follower does not block persistence or other followers.
        socket.close(CLOSE_INTERNAL_ERROR, "reconnect");
      }
    }
  }

  /**
   * Counts follower sockets & finds the earliest lifetime deadline among them. With `close`, ends
   * the expired ones first; a socket from before attachments existed counts as expired.
   */
  private sweepSockets(now: number, close: boolean): { next: number; open: number } {
    // A socket already closing, such as after a failed send, no longer holds a place.
    const sockets = this.ctx
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.READY_STATE_OPEN)
      .map((socket) => ({ deadline: socketDeadline(socket), socket }));
    const isExpired = ({ deadline }: { deadline: number }): boolean => close && now >= deadline;
    for (const { socket } of sockets.filter((entry) => isExpired(entry))) {
      closeExpired(socket);
    }
    const open = sockets.filter((entry) => !isExpired(entry));
    return { next: Math.min(...open.map(({ deadline }) => deadline)), open: open.length };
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
      if (now >= retiresAt(meta)) {
        await this.tombstone();
        return;
      }
      const deadline = await this.expireEnvelope(meta, now);
      await this.ctx.storage.setAlarm(Math.min(deadline, sockets.next));
    });
  }

  /** Deletes an expired envelope, and returns when the mailbox next needs attention. */
  private async expireEnvelope(meta: LiveMailbox, now: number): Promise<number> {
    const expiresAt = meta.lastUpload + ENVELOPE_TTL;
    if (now < expiresAt) {
      return expiresAt;
    }
    // A socket deadline can wake the alarm after expiry too; announce `empty` only once.
    if (await this.ctx.storage.delete("envelope")) {
      this.broadcast(Mailbox.push({ state: "empty" }));
    }
    return retiresAt(meta);
  }

  webSocketMessage(socket: WebSocket): void {
    socket.close(CLOSE_POLICY_VIOLATION, "read-only");
  }
  webSocketClose(socket: WebSocket): void {
    socket.close(CLOSE_NORMAL, "closed");
  }
  webSocketError(socket: WebSocket): void {
    socket.close(CLOSE_INTERNAL_ERROR, "reconnect");
  }
}
