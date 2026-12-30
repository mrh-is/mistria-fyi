import type { Stateful } from "#lib/utils/mutable.js";

import { HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from "./http-status.js";
import { DAY, HOUR, isFailureKind, json, paused, rateLimited, smallJson } from "./shared.js";
import type { FailureKind } from "./shared.js";

/** UTC date (`YYYY-MM-DD`) → counts per kind, for the last {@link FAILURE_DAYS} days. */
type FailureCounts = Readonly<Record<string, Readonly<Partial<Record<FailureKind, number>>>>>;
const FAILURE_DAYS = 14;
/** The most one batch may add to a kind; an isolate can't plausibly fail more in one interval. */
const MAX_FAILURE_BATCH = 1_000_000;

interface Usage {
  readonly clients: Readonly<Record<string, number>>;
  readonly count: number;
  readonly day: number;
  readonly hour: number;
}

/** The longest an admin can pause the relay. */
const MAX_PAUSE_DAYS = 7;
const MAX_CREATES_PER_DAY = 200;
const MAX_CLIENT_CREATES_PER_HOUR = 3;
/** The length of `YYYY-MM-DD`. */
const ISO_DATE_LENGTH = 10;

const utcDate = (time: number): string => new Date(time).toISOString().slice(0, ISO_DATE_LENGTH);

const isFailureCount = (entry: readonly [string, unknown]): entry is [FailureKind, number] => {
  const [kind, count] = entry;
  return (
    isFailureKind(kind) &&
    typeof count === "number" &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    count <= MAX_FAILURE_BATCH
  );
};

/** One account-wide cap & expiring kill switch, with no mailbox inventory or raw addresses. */
export class RelayControl implements DurableObject {
  private readonly ctx: Stateful<DurableObjectState>;

  constructor(ctx: Stateful<DurableObjectState>) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/gate") {
      // A read-only lookup needs no lock; Worker isolates cache its answer.
      return Response.json({ until: (await this.ctx.storage.get<number>("pausedUntil")) ?? 0 });
    }
    return this.ctx.blockConcurrencyWhile(() => this.handle(path, request, Date.now()));
  }

  private async handle(path: string, request: Request, now: number): Promise<Response> {
    if (path === "/failure") {
      return this.countFailures(await smallJson(request), now);
    }
    if (path === "/failures") {
      return Response.json({ failures: await this.failures(now) });
    }
    if (path === "/pause") {
      return this.pause(await smallJson(request), now);
    }
    const pausedUntil = (await this.ctx.storage.get<number>("pausedUntil")) ?? 0;
    if (pausedUntil > now) {
      return paused(pausedUntil);
    }
    return path === "/admit"
      ? this.admit(await request.text(), now)
      : json("not-found", HTTP_NOT_FOUND);
  }

  private async pause(
    body: Readonly<Record<string, unknown>> | undefined,
    now: number,
  ): Promise<Response> {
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

  /** Counts one creation against its client's hour & the account's day, if both have room. */
  private async admit(client: string, now: number): Promise<Response> {
    if (!/^[\da-f]{4}$/u.test(client)) {
      return json("bad-request", HTTP_BAD_REQUEST);
    }
    const day = Math.floor(now / DAY);
    const hour = Math.floor(now / HOUR);
    const { clients, count } = await this.usage(day, hour);
    const clientCount = clients[client] ?? 0;
    if (count >= MAX_CREATES_PER_DAY || clientCount >= MAX_CLIENT_CREATES_PER_HOUR) {
      return rateLimited(count >= MAX_CREATES_PER_DAY ? (day + 1) * DAY : (hour + 1) * HOUR);
    }
    await this.saveUsage({
      clients: { ...clients, [client]: clientCount + 1 },
      count: count + 1,
      day,
      hour,
    });
    return json("live");
  }

  private async saveUsage(usage: Usage): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("usage", usage);
      await storage.setAlarm((usage.hour + 1) * HOUR);
    });
  }

  /** The counts so far this hour & day; a new hour or day starts from none. */
  private async usage(day: number, hour: number): Promise<Pick<Usage, "clients" | "count">> {
    const previous = await this.ctx.storage.get<Usage>("usage");
    return {
      clients: previous?.hour === hour ? previous.clients : {},
      count: previous?.day === day ? previous.count : 0,
    };
  }

  /** The kept days' counts, dropping any older than {@link FAILURE_DAYS}. */
  private async failures(now: number): Promise<FailureCounts> {
    const oldest = utcDate(now - (FAILURE_DAYS - 1) * DAY);
    const stored = (await this.ctx.storage.get<FailureCounts>("failures")) ?? {};
    return Object.fromEntries(Object.entries(stored).filter(([date]) => date >= oldest));
  }

  /** Adds a batch of `{ kind: count }` to today, accepting only allowlisted kinds. */
  private async countFailures(
    batch: Readonly<Record<string, unknown>> | undefined,
    now: number,
  ): Promise<Response> {
    // The allowlist is checked again here, so nothing else can reach storage under this key.
    const entries = Object.entries(batch ?? {});
    if (entries.length === 0 || !entries.every((entry) => isFailureCount(entry))) {
      return json("bad-request", HTTP_BAD_REQUEST);
    }
    await this.saveFailures(await this.addToday(entries, now));
    return new Response(undefined, { status: 204 });
  }

  /** The kept days' counts with a batch added to today's. */
  private async addToday(
    entries: readonly (readonly [FailureKind, number])[],
    now: number,
  ): Promise<FailureCounts> {
    const failures = await this.failures(now);
    const today = utcDate(now);
    const counts = { ...failures[today] };
    for (const [kind, count] of entries) {
      counts[kind] = (counts[kind] ?? 0) + count;
    }
    return { ...failures, [today]: counts };
  }

  private async saveFailures(failures: FailureCounts): Promise<void> {
    const pruneAt = RelayControl.pruneAt(failures);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put("failures", failures);
      const alarm = await storage.getAlarm();
      if (alarm === null || alarm > pruneAt) {
        await storage.setAlarm(pruneAt);
      }
    });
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
