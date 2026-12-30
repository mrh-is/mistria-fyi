import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter, Builder } from "@sveltejs/kit";

import type { Stateful } from "#lib/utils/mutable.js";

import type { CspDirectives } from "../security/csp-directives.js";
import { inlineScriptHashes } from "../security/inline-scripts.js";
import type { CspScriptHash } from "../security/inline-scripts.js";
import { SECURITY_HEADERS, serializeCsp } from "../security/security-headers.js";
import { LOCALE_CODES } from "../types/locale.js";

/** A prerendered page: its URL path & the HTML SvelteKit wrote for it. */
interface PrerenderedPage {
  readonly html: string;
  readonly path: string;
}

/** Cloudflare's documented `_headers` caps: rules per file & characters per line. */
const HEADERS_RULE_LIMIT = 100;
const HEADERS_LINE_LIMIT = 2000;

/** Rules `@sveltejs/adapter-cloudflare` appends after ours (`/_app/*` & `/_app/immutable/*`). */
const ADAPTER_HEADER_RULES = 2;

/**
 * Workers serves text files with no charset, unlike `vite preview`, so browsers would garble the
 * accented names & curly quotes in the license notices. HTML pages declare theirs in a `<meta>`.
 */
const CHARSET_RULES = ["", "/licenses.txt", "  Content-Type: text/plain; charset=utf-8"];

const LOCALE_SET: ReadonlySet<string> = new Set(LOCALE_CODES);
const LOCALIZED_PATH = /^\/(?<locale>[^/]+)(?<rest>\/.+)$/u;

/**
 * The `_headers` pattern covering `pagePath` and its other locales' copies: `/en/data` becomes
 * `/:locale/data`, so one rule serves a route in every locale and the file stays well under its
 * rule cap. A locale's home (`/en`) keeps its literal path, since `/:locale` would also match
 * every top-level static file.
 */
const routePattern = (pagePath: string): string => {
  const match = LOCALIZED_PATH.exec(pagePath);
  return match?.[1] !== undefined && LOCALE_SET.has(match[1]) ? `/:locale${match[2]}` : pagePath;
};

/** `directives`, also allowing inline scripts with these hashes. */
const withScriptHashes = (
  directives: CspDirectives,
  hashes: Iterable<CspScriptHash>,
): CspDirectives => {
  const scriptSrc = directives["script-src"] ?? [];
  return {
    ...directives,
    "script-src": [...new Set([...scriptSrc, ...hashes])],
  };
};

/**
 * A rule per prerendered route, replacing the `/*` rule's CSP with one that also allows the
 * route's inline scripts by hash. A prerendered page carries SvelteKit's start script inline, and
 * the `/*` policy (no nonce, no hash for it) would block it: a browser enforces every policy it
 * receives, `<meta>` & header alike. The header keeps `frame-ancestors`, which a `<meta>` policy
 * can't express. `! Content-Security-Policy` detaches the inherited value; without it, Cloudflare
 * would join both values with a comma, which browsers read as two policies. The adapter's own
 * `/_app/immutable/*` rule detaches & resets `Cache-Control` the same way.
 */
const prerenderedCspRules = (
  directives: CspDirectives,
  pages: readonly PrerenderedPage[],
): string[] => {
  const hashesByPattern = new Map<string, Set<CspScriptHash>>();
  for (const page of pages) {
    const pattern = routePattern(page.path);
    const hashes = hashesByPattern.get(pattern) ?? new Set<CspScriptHash>();
    for (const hash of inlineScriptHashes(page.html)) {
      hashes.add(hash);
    }
    hashesByPattern.set(pattern, hashes);
  }
  return [...hashesByPattern]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .flatMap(([pattern, hashes]) => {
      const policy = serializeCsp(withScriptHashes(directives, hashes));
      return ["", pattern, "  ! Content-Security-Policy", `  Content-Security-Policy: ${policy}`];
    });
};

/**
 * Renders the `_headers` file: the CSP & every security header on `/*`, and a script-hash CSP for
 * each prerendered route. The adapter appends its own `/_app/*` cache rules to whatever this
 * produces. Throws rather than emit a file Cloudflare would reject or truncate.
 *
 * Workers applies matching rules in byte order of their patterns, not file order. `/` sorts before
 * `/*`, so a rule for the root page couldn't detach the `/*` policy, and the page would get both.
 * The `/*` policy allows the root page's script hashes itself instead. Every other pattern sorts
 * after `/*`.
 */
const renderHeadersFile = (
  directives: CspDirectives,
  prerenderedPages: readonly PrerenderedPage[] = [],
): string => {
  const rootHashes = prerenderedPages
    .filter((page) => page.path === "/")
    .flatMap((page) => inlineScriptHashes(page.html));
  const headers: [string, string][] = [
    ["Content-Security-Policy", serializeCsp(withScriptHashes(directives, rootHashes))],
    ...Object.entries(SECURITY_HEADERS),
  ];
  const lines = [
    "# Generated at build time from src/lib/security/. Do not edit; it is not committed.",
    "/*",
    ...headers.map(([name, value]) => `  ${name}: ${value}`),
    ...prerenderedCspRules(
      directives,
      prerenderedPages.filter((page) => page.path !== "/"),
    ),
    ...CHARSET_RULES,
    "",
  ];
  const tooLong = lines.find((line) => line.length > HEADERS_LINE_LIMIT);
  if (tooLong !== undefined) {
    throw new Error(
      `A _headers line is ${tooLong.length} characters; Cloudflare caps lines at ${HEADERS_LINE_LIMIT}.`,
    );
  }
  const ruleCount = lines.filter((line) => line.startsWith("/")).length + ADAPTER_HEADER_RULES;
  if (ruleCount > HEADERS_RULE_LIMIT) {
    throw new Error(
      `_headers has ${ruleCount} rules; Cloudflare caps it at ${HEADERS_RULE_LIMIT}.`,
    );
  }
  return lines.join("\n");
};

/** Every page SvelteKit prerendered, read through the builder's public API. */
const readPrerenderedPages = (builder: Stateful<Builder>): PrerenderedPage[] => {
  const scratch = mkdtempSync(path.join(tmpdir(), "mfg-prerendered-"));
  try {
    builder.writePrerendered(scratch);
    return [...builder.prerendered.pages].map(([pagePath, { file }]) => ({
      html: readFileSync(path.join(scratch, file), "utf8"),
      path: pagePath,
    }));
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
};

/**
 * Wraps `adapter` so Cloudflare's `_headers` file is written just before it adapts the
 * build. `@sveltejs/adapter-cloudflare` reads `_headers` from the working directory then, after
 * prerendering, so the prerendered pages' script hashes are known. Generating it here keeps the
 * static-file CSP and the rendered-page CSP one source; the file is gitignored so a hand edit
 * can't drift from it.
 */
const withHeadersFile = (
  adapter: Stateful<Adapter>,
  directives: CspDirectives,
  directory = process.cwd(),
): Adapter => ({
  ...adapter,
  async adapt(builder) {
    const content = renderHeadersFile(directives, readPrerenderedPages(builder));
    writeFileSync(path.join(directory, "_headers"), content);
    await adapter.adapt(builder);
  },
});

export { HEADERS_LINE_LIMIT, HEADERS_RULE_LIMIT, renderHeadersFile, withHeadersFile };
export type { PrerenderedPage };
