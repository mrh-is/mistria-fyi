/**
 * The follow link is `https://mistria.fyi/sync#<key>`; the key never reaches a server. Building &
 * parsing the link each go through one function ({@link buildFollowLink} &
 * {@link parseFollowLink}), so a change to the link's form changes only them.
 */

import type { Brand } from "valibot";

import { fromBase64url, randomBytes, toBase64url } from "./encoding.js";

/** The production origin a follow link names. */
const FOLLOW_LINK_ORIGIN = "https://mistria.fyi";

/** The sync page's path, unprefixed: the bare-path stub picks the locale & keeps the fragment. */
const FOLLOW_LINK_PATH = "/sync";

const KEY_BYTES = 32;

const WRITE_TOKEN_BYTES = 32;

/** A follow key: 32 random bytes as 43 characters of base64url. */
type FollowKey = Brand<"FollowKey"> & string;

/** A relay write token: 256 random bits as 43 characters of base64url. */
type WriteToken = string;

const generateFollowKey = (): FollowKey =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 32 random bytes in base64url, which is what a follow key is
  toBase64url(randomBytes(KEY_BYTES)) as FollowKey;

const generateWriteToken = (): WriteToken => toBase64url(randomBytes(WRITE_TOKEN_BYTES));

/** Whether `text` is a well-formed follow key. */
const isFollowKey = (text: string): text is FollowKey =>
  fromBase64url(text, KEY_BYTES) !== undefined;

/** The link a code holds. `origin` is the production site's, unless a preview shares its own. */
const buildFollowLink = (key: FollowKey, origin: string = FOLLOW_LINK_ORIGIN): string =>
  `${origin}${FOLLOW_LINK_PATH}#${key}`;

const parseUrl = (text: string): undefined | URL => {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

/**
 * The key in a scanned, pasted, or opened link, or `undefined` when it isn't a follow link. A
 * pasted link may leave off its scheme, & the path may carry a locale prefix (`/ja/sync`), since
 * the address bar shows one once the page opens. Any host is accepted: the key alone decides which
 * mailbox opens, so a preview's link works on that preview.
 */
const parseFollowLink = (text: string): FollowKey | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return undefined;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = parseUrl(withScheme);
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.search !== "" ||
    !/^(?:\/[A-Za-z-]+)?\/sync\/?$/u.test(url.pathname)
  ) {
    return undefined;
  }
  const key = url.hash.slice(1);
  return isFollowKey(key) ? key : undefined;
};

export {
  buildFollowLink,
  FOLLOW_LINK_ORIGIN,
  FOLLOW_LINK_PATH,
  generateFollowKey,
  generateWriteToken,
  isFollowKey,
  KEY_BYTES,
  parseFollowLink,
};
export type { FollowKey, WriteToken };
