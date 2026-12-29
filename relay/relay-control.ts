import { HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from "./http-status.js";
import { DAY, HOUR, isFailureKind, json, paused, rateLimited, smallJson } from "./shared.js";
import type { FailureKind } from "./shared.js";

/** UTC date (`YYYY-MM-DD`) → counts per kind, for the last {@link FAILURE_DAYS} days. */
type FailureCounts = Record<string, Partial<Record<FailureKind, number>>>;
const FAILURE_DAYS = 14;
/** The most one batch may add to a kind; an isolate can't plausibly fail more in one interval. */
const MAX_FAILURE_BATCH = 1_000_000;

interface Usage {
  clients: Record<string, number>;
  count: number;
  day: number;
  hour: number;
}

/** The longest an admin can pause the relay. */
const MAX_PAUSE_DAYS = 7;
const MAX_CREATES_PER_DAY = 200;
const MAX_CLIENT_CREATES_PER_HOUR = 3;
/** The length of `YYYY-MM-DD`. */
const ISO_DATE_LENGTH = 10;

const utcDate = (time: number): string => new Date(time).toISOString().slice(0, ISO_DATE_LENGTH);

/** One account-wide cap & expiring kill switch, with no mailbox inventory or raw addresses. */
export class RelayControl implements DurableObject {
  private readonly ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/gate") {
      // A read-only lookup needs no lock; Worker isolates cache its answer.
      return Response.json({ until: (await this.ctx.storage.get<number>("pausedUntil")) ?? 0 });
    }
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      if (path === "/failure") {
        return this.countFailures(await smallJson(request), now);
      }
      if (path === "/failures") {
        return Response.json({ failures: await this.failures(now) });
      }
      if (path === "/pause") {
        const body = await smallJson(request);
        if (!body) {
          return json("bad-request", HTTP_BAD_REQUEST);
        }
        const until = body.until ?? now + DAY;
        if (
          typeof until !== "number" ||
          !Number.isSafeInteger(until) ||
          until < 0 ||
          until > now + MAX_PAUSE_DAYS * DAY
        ) {
          return json("bad-request", HTTP_BAD_REQUEST);
        }
        await this.ctx.storage.put("pausedUntil", until);
        return Response.json({ until });
      }
      const pausedUntil = await this.ctx.storage.get<number>("pausedUntil");
      if (pausedUntil !== undefined && pausedUntil > now) {
        return paused(pausedUntil);
      }
      if (path !== "/admit") {
        return json("not-found", HTTP_NOT_FOUND);
      }
      const client = await request.text();
      if (!/^[\da-f]{4}$/u.test(client)) {
        return json("bad-request", HTTP_BAD_REQUEST);
      }
      const day = Math.floor(now / DAY);
      const hour = Math.floor(now / HOUR);
      const previous = await this.ctx.storage.get<Usage>("usage");
      const clients = previous?.hour === hour ? previous.clients : {};
      const count = previous?.day === day ? previous.count : 0;
      if (count >= MAX_CREATES_PER_DAY || (clients[client] ?? 0) >= MAX_CLIENT_CREATES_PER_HOUR) {
        return rateLimited(count >= MAX_CREATES_PER_DAY ? (day + 1) * DAY : (hour + 1) * HOUR);
      }
      clients[client] = (clients[client] ?? 0) + 1;
      await this.ctx.storage.transaction(async (storage) => {
        await storage.put("usage", { clients, count: count + 1, day, hour } satisfies Usage);
        await storage.setAlarm((hour + 1) * HOUR);
      });
      return json("live");
    });
  }

  /** The kept days' counts, dropping any older than {@link FAILURE_DAYS}. */
  private async failures(now: number): Promise<FailureCounts> {
    const oldest = utcDate(now - (FAILURE_DAYS - 1) * DAY);
    const stored = (await this.ctx.storage.get<FailureCounts>("failures")) ?? {};
    return Object.fromEntries(Object.entries(stored).filter(([date]) => date >= oldest));
  }

  /** Adds a batch of `{ kind: count }` to today, accepting only allowlisted kinds. */
  private async countFailures(
    batch: null | Record<string, unknown>,
    now: number,
  ): Promise<Response> {
    const entries: [FailureKind, number][] = [];
    // The allowlist is checked again here, so nothing else can reach storage under this key.
    for (const [kind, count] of Object.entries(batch ?? {})) {
      if (
        !isFailureKind(kind) ||
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count <= 0 ||
        count > MAX_FAILURE_BATCH
      ) {
        return json("bad-request", HTTP_BAD_REQUEST);
      }
      entries.push([kind, count]);
    }
    if (entries.length === 0) {
      return json("bad-request", HTTP_BAD_REQUEST);
    }
    const failures = await this.failures(now);
    const today = utcDate(now);
    const counts = { ...failures[today] };
    for (const [kind, count] of entries) {
      counts[kind] = (counts[kind] ?? 0) + count;
    }
    failures[today] = counts;
    const pruneAt = RelayControl.pruneAt(failures);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("failures", failures);
      const alarm = await storage.getAlarm();
      if (alarm === null || alarm > pruneAt) {
        await storage.setAlarm(pruneAt);
      }
    });
    return new Response(null, { status: 204 });
  }

  /** When the oldest kept day's counts fall out of the {@link FAILURE_DAYS} window. */
  private static pruneAt(failures: FailureCounts): number {
    const oldest = Math.min(...Object.keys(failures).map((date) => Date.parse(date)));
    return oldest + FAILURE_DAYS * DAY;
  }

  alarm(): Promise<void> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const usage = await this.ctx.storage.get<Usage>("usage");
      if (usage && usage.hour < Math.floor(Date.now() / HOUR)) {
        // The global daily counter survives; the previous hour's shared buckets do not.
        await this.ctx.storage.put("usage", {
          ...usage,
          clients: {},
          hour: Math.floor(Date.now() / HOUR),
        });
      }
      // Drop counts past the window even when no failure or admin read comes along to do it.
      const stored = await this.ctx.storage.get<FailureCounts>("failures");
      if (stored) {
        const failures = await this.failures(Date.now());
        if (Object.keys(failures).length === 0) {
          await this.ctx.storage.delete("failures");
        } else {
          await this.ctx.storage.put("failures", failures);
          await this.ctx.storage.setAlarm(RelayControl.pruneAt(failures));
        }
      }
    });
  }
}
