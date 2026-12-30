import type { Stateful } from "#lib/utils/mutable.js";

import {
  CLOSE_INTERNAL_ERROR,
  CLOSE_NORMAL,
  CLOSE_POLICY_VIOLATION,
  Followers,
  MAX_FOLLOWERS,
  envelopeMessage,
  pushMessage,
} from "./followers.js";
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
  MAX_ENVELOPE,
  MINUTE,
  bearer,
  bodyBytes,
  control,
  hash,
  json,
  rateLimited,
  sameSecret,
  smallJson,
} from "./shared.js";
import type { Env } from "./shared.js";
import { checkTurnstile } from "./turnstile.js";
import { refuseCounter, uploadCounter, uploadsToday } from "./upload-rules.js";
import type { LiveMailbox, MailboxMeta } from "./upload-rules.js";
import {
  ENVELOPE_CONTENT_TYPE,
  FOLLOW_PROTOCOL_VERSION,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
} from "./wire.js";

const ENVELOPE_TTL_DAYS = 30;
const ENVELOPE_TTL = ENVELOPE_TTL_DAYS * DAY;
const MAILBOX_TTL_DAYS = 365;
const MAILBOX_TTL = MAILBOX_TTL_DAYS * DAY;
/** AES-GCM's 96-bit nonce & 128-bit tag, which every sealed envelope holds. */
const MIN_ENVELOPE_BYTES = 28;
/** When a mailbox nobody uploads to expires. */
const retiresAt = ({ createdAt, lastUpload }: LiveMailbox): number =>
  Math.max(lastUpload, createdAt) + MAILBOX_TTL;

interface EnvelopeUpload {
  readonly counter: number;
  readonly now: number;
}

/** SQLite-backed, one object per public mailbox ID; no schema initialization on reads. */
export class Mailbox implements DurableObject {
  protected readonly ctx: Stateful<DurableObjectState>;
  private readonly env: Env;
  private readonly followers: Followers;

  constructor(ctx: Stateful<DurableObjectState>, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.followers = new Followers(ctx);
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
      (await checkTurnstile(await smallJson(request), this.env)) ??
      (await this.checkAdmission(request.headers.get("X-Relay-Client")));
    return refusal ?? this.start(tokenHash);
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
    const sockets = this.followers.sweep(now);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put({ envelope: bytes, meta: next });
      // Keep an earlier socket deadline; the alarm closes expired followers too.
      await storage.setAlarm(Math.min(now + ENVELOPE_TTL, sockets.next));
    });
    this.followers.broadcast(envelopeMessage(next.counter, bytes));
    return json("stored");
  }

  private async read(request: Request, meta: LiveMailbox): Promise<Response> {
    const bytes =
      Date.now() < meta.lastUpload + ENVELOPE_TTL
        ? await this.ctx.storage.get<ArrayBuffer>("envelope")
        : undefined;
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      return this.follow(() =>
        bytes ? envelopeMessage(meta.counter, bytes) : pushMessage({ state: "empty" }),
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
    if (this.followers.sweep(now).open >= MAX_FOLLOWERS) {
      return rateLimited(now + MINUTE);
    }
    const { client, deadline, server } = this.followers.accept(now);
    await this.alarmBy(deadline);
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

  private async tombstone(): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("meta", { retired: true });
      await storage.delete("envelope");
      await storage.deleteAlarm();
    });
    this.followers.broadcast(pushMessage({ state: "retired" }), true);
  }

  alarm(): Promise<void> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const sockets = this.followers.sweep(now);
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
      this.followers.broadcast(pushMessage({ state: "empty" }));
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
