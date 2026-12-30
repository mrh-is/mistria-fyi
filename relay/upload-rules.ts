import { HTTP_BAD_REQUEST, HTTP_CONFLICT } from "./http-status.js";
import { DAY, MINUTE, json, rateLimited } from "./shared.js";
import {
  ENVELOPE_CONTENT_TYPE,
  FOLLOW_PROTOCOL_VERSION,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
} from "./wire.js";

interface LiveMailbox {
  readonly counter: number;
  readonly createdAt: number;
  readonly digest: string;
  readonly lastUpload: number;
  readonly retired: false;
  readonly tokenHash: string;
  readonly uploadCount: number;
  readonly uploadDay: number;
}
type MailboxMeta = { readonly retired: true } | LiveMailbox;

const MAX_UPLOADS_PER_DAY = 60;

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

export { refuseCounter, uploadCounter, uploadsToday };
export type { LiveMailbox, MailboxMeta };
