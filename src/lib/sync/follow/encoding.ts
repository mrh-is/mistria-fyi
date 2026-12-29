const BASE64URL = /^[A-Za-z0-9_-]+$/u;

// ---------------------------------------------------------------------------------------------
// Encoding

const toBase64url = (bytes: Uint8Array<ArrayBuffer>): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
};

/**
 * Decodes canonical base64url of exactly `length` bytes, or `undefined`. Canonical means it
 * re-encodes to the same text, so one key has one spelling.
 */
const fromBase64url = (text: string, length: number): Uint8Array<ArrayBuffer> | undefined => {
  if (!BASE64URL.test(text)) {
    return undefined;
  }
  let binary: string;
  try {
    binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  } catch {
    return undefined;
  }
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  if (bytes.length !== length || toBase64url(bytes) !== text) {
    return undefined;
  }
  return bytes;
};

const randomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(length));

export { fromBase64url, randomBytes, toBase64url };
