import { HEX_RADIX, HOUR, encoder, toHex } from "./shared.js";

const IPV4_PARTS = 4;

const MAX_BYTE = 255;

const BITS_PER_BYTE = 8;

const IPV6_GROUPS = 8;

/** An IPv6 group is 16 bits: four hexadecimal digits. */
const IPV6_GROUP_DIGITS = 4;

/** The groups that make up a /64 prefix. */
const IPV6_PREFIX_GROUPS = 4;

/** `::ffff:0:0/96`, which spells an IPv4 address in IPv6: five zero groups, then this one. */
const IPV4_MAPPED_ZERO_GROUPS = 5;

const IPV4_MAPPED_MARKER = 0xff_ff;

/** An IPv6 address's eight groups, or `undefined` when it isn't one. */
const ipv6Groups = (ip: string): number[] | undefined => {
  if (!/^[\da-f:.]+$/iu.test(ip)) {
    return undefined;
  }
  let canonical: string;
  try {
    canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  } catch {
    return undefined;
  }
  const [head = [], tail = []] = canonical.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: IPV6_GROUPS - head.length - tail.length }, () => "0");
  return [...head, ...zeros, ...tail].map((group) => Number.parseInt(group, HEX_RADIX));
};

/** Canonical IPv4 address or IPv6 /64; temporary IPv6 addresses share one budget. */
const clientPrefix = (ip: string): string | undefined => {
  if (!ip.includes(":")) {
    const parts = ip.split(".");
    return parts.length === IPV4_PARTS &&
      parts.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= MAX_BYTE)
      ? parts.map(Number).join(".")
      : undefined;
  }
  const groups = ipv6Groups(ip);
  if (!groups) {
    return undefined;
  }
  if (
    groups.slice(0, IPV4_MAPPED_ZERO_GROUPS).every((group) => group === 0) &&
    groups[IPV4_MAPPED_ZERO_GROUPS] === IPV4_MAPPED_MARKER
  ) {
    // IPv4-mapped IPv6 uses the same address budget as its dotted-decimal spelling.
    return groups
      .slice(IPV4_MAPPED_ZERO_GROUPS + 1)
      .flatMap((group) => [group >> BITS_PER_BYTE, group & MAX_BYTE])
      .join(".");
  }
  return `${groups
    .slice(0, IPV6_PREFIX_GROUPS)
    .map((group) => group.toString(HEX_RADIX).padStart(IPV6_GROUP_DIGITS, "0"))
    .join(":")}/64`;
};

const clientBucket = async (prefix: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const hour = Math.floor(Date.now() / HOUR);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`sync-create:${hour}:${prefix}`),
  );
  // Deliberately many-to-one: no recoverable per-address pseudonym enters SQLite or its backups.
  return toHex(new Uint8Array(signature).subarray(0, 2));
};

export { clientBucket, clientPrefix };
