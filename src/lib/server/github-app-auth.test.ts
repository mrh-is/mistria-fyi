import { describe, expect, it, vi } from "vitest";

import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { generateTestRsaKey } from "#lib/test-utils/rsa-test-key.js";

import {
  GitHubAppAuthError,
  createAppJwt,
  createInstallationTokenProvider,
} from "./github-app-auth.js";
import type { GitHubAppCredentials } from "./github-app-auth.js";

// A throwaway key generated per run; nothing here is a real GitHub App credential.
const { privateKeyPem, publicKey } = await generateTestRsaKey();

const NOW_MS = Date.UTC(2026, 9, 22, 12, 0, 0);
const NOW_SECONDS = NOW_MS / 1000;

const credentials = (overrides: Partial<GitHubAppCredentials> = {}): GitHubAppCredentials => ({
  appId: "123456",
  installationId: "7890",
  privateKeyPem,
  ...overrides,
});

const base64UrlDecode = (segment: string): Uint8Array<ArrayBuffer> => {
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return new Uint8Array(Array.from(atob(padded), (char) => char.codePointAt(0) ?? 0));
};

const decodeSegment = (segment: string): unknown =>
  JSON.parse(new TextDecoder().decode(base64UrlDecode(segment))) as unknown;

const tokenResponse = (token: string, expiresAt: Date, headers: HeadersInit = {}): Response =>
  Response.json(
    { expires_at: expiresAt.toISOString(), permissions: { issues: "write" }, token },
    { headers, status: 201 },
  );

describe(createAppJwt, () => {
  it("signs an RS256 JWT with the App ID & a backdated, nine-minute window", async () => {
    const jwt = await createAppJwt("123456", privateKeyPem, NOW_MS);
    const [header, payload, signature] = jwt.split(".");

    expect(decodeSegment(header)).toStrictEqual({ alg: "RS256", typ: "JWT" });
    expect(decodeSegment(payload)).toStrictEqual({
      exp: NOW_SECONDS + 9 * 60,
      iat: NOW_SECONDS - 60,
      iss: "123456",
    });

    const verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      base64UrlDecode(signature),
      new TextEncoder().encode(`${header}.${payload}`),
    );

    expect(verified).toBe(true);
  });

  it("uses unpadded base64url segments", async () => {
    const jwt = await createAppJwt("123456", privateKeyPem, NOW_MS);

    expect(jwt.split(".")).toHaveLength(3);
    expect(jwt).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/u);
  });

  it("accepts a key stored with escaped newlines", async () => {
    const escaped = privateKeyPem.replaceAll("\n", String.raw`\n`);

    await expect(createAppJwt("123456", escaped, NOW_MS)).resolves.toMatch(/^[\w-]+\./u);
  });

  it("rejects a PKCS#1 key without echoing it", async () => {
    const pkcs1 = privateKeyPem.replaceAll("PRIVATE KEY", "RSA PRIVATE KEY");

    await expect(createAppJwt("123456", pkcs1, NOW_MS)).rejects.toMatchObject({
      message: expect.not.stringContaining(privateKeyPem.split("\n")[1]) as unknown,
      name: "GitHubAppAuthError",
    });
    await expect(createAppJwt("123456", pkcs1, NOW_MS)).rejects.toThrow(/PKCS#8/u);
  });

  it("rejects key material that does not import, without echoing it", async () => {
    await expect(
      createAppJwt(
        "123456",
        "-----BEGIN PRIVATE KEY-----\nbm90LWEta2V5\n-----END PRIVATE KEY-----",
        NOW_MS,
      ),
    ).rejects.toMatchObject({
      message: expect.not.stringContaining("bm90LWEta2V5") as unknown,
      name: "GitHubAppAuthError",
    });
  });
});

const installationRequest = async () => {
  const { fetchMock, provider } = createExchangeFixture();
  await provider.getToken(credentials());
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { headers: new Headers(init.headers), init, url };
};

const createExchangeFixture = () => {
  const fetchMock = vi.fn<() => Promise<Response>>(() =>
    Promise.resolve(tokenResponse("ghs_installation_1", new Date(NOW_MS + 60 * 60 * 1000))),
  );
  const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });
  return { fetchMock, provider };
};

describe("createInstallationTokenProvider: installation token exchange", () => {
  it("exchanges the App JWT for an installation token", async () => {
    const { fetchMock, provider } = createExchangeFixture();

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_installation_1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the GitHub installation token request with the expected API headers", async () => {
    const { headers, init, url } = await installationRequest();

    expect(url).toBe("https://api.github.com/app/installations/7890/access_tokens");
    expect(init.method).toBe("POST");

    expect(headers.get("Accept")).toBe("application/vnd.github+json");
    expect(headers.get("X-GitHub-Api-Version")).toBe("2022-11-28");
    expect(headers.get("User-Agent")).toBe("Mistria-Field-Guide-Feedback");
  });

  it("sends the App JWT, requested permissions, & abort signal to GitHub", async () => {
    const { headers, init } = await installationRequest();

    const authorization = requireFixture(
      headers.get("Authorization"),
      "Missing GitHub authorization header",
    );

    expect(authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/u);

    const [, payload] = authorization.slice("Bearer ".length).split(".");

    expect(decodeSegment(payload)).toMatchObject({ iss: "123456" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toStrictEqual({
      permissions: { issues: "write" },
      repositories: ["mistria-fyi"],
    });
  });

  it("encodes the installation ID into the request path", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() =>
      Promise.resolve(tokenResponse("ghs_installation_1", new Date(NOW_MS + 60 * 60 * 1000))),
    );
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await provider.getToken(credentials({ installationId: "../../user" }));

    const [url] = fetchMock.mock.calls[0] as unknown as [string];

    expect(url).toBe("https://api.github.com/app/installations/..%2F..%2Fuser/access_tokens");
  });
});

const startConcurrentTokenExchanges = async () => {
  // Workers can't share pending I/O across request contexts, so concurrent callers never await
  // one shared exchange; only a settled token is shared.
  const resolvers: ((response: Response) => void)[] = [];
  const fetchMock = vi.fn<() => Promise<Response>>(() => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    resolvers.push(resolve);
    return promise;
  });
  const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

  const first = provider.getToken(credentials());
  const second = provider.getToken(credentials());
  await vi.waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  return { fetchMock, first, provider, resolvers, second };
};

const sortedTokens = async (first: Promise<string>, second: Promise<string>): Promise<string[]> => {
  const results = await Promise.all([first, second]);
  return results.toSorted();
};

const providerWithExpiringToken = () => {
  let now = NOW_MS;
  const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
  const fetchMock = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(tokenResponse("ghs_first", expiresAt))
    .mockResolvedValueOnce(tokenResponse("ghs_second", new Date(NOW_MS + 2 * 60 * 60 * 1000)));
  const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => now });
  return {
    expiresAt,
    fetchMock,
    provider,
    setTime: (value: number) => {
      now = value;
    },
  };
};

describe("createInstallationTokenProvider: token caching & concurrent exchanges", () => {
  it("reuses the cached token until five minutes before it expires", async () => {
    const { expiresAt, fetchMock, provider, setTime } = providerWithExpiringToken();

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_first");

    setTime(expiresAt.getTime() - 5 * 60 * 1000 - 1);

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_first");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setTime(expiresAt.getTime() - 5 * 60 * 1000);

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_second");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [0, 1],
    [1, 0],
  ])(
    "gives each concurrent caller its own exchange (fetch %i settles before fetch %i)",
    async (firstSettled, lastSettled) => {
      // Workers can't share pending I/O across request contexts, so concurrent callers never await
      // one shared exchange; only a settled token is shared.
      const { fetchMock, first, provider, resolvers, second } =
        await startConcurrentTokenExchanges();
      const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
      const tokens = ["ghs_exchange_0", "ghs_exchange_1"];
      // JWT signing can reorder fetch arrival, so identify exchanges by fetch order, not caller order.
      resolvers[firstSettled]?.(tokenResponse(tokens[firstSettled], expiresAt));

      await expect(Promise.race([first, second])).resolves.toBe(tokens[firstSettled]);
      await expect(provider.getToken(credentials())).resolves.toBe(tokens[firstSettled]);

      resolvers[lastSettled]?.(tokenResponse(tokens[lastSettled], expiresAt));

      await expect(sortedTokens(first, second)).resolves.toStrictEqual(tokens);
      await expect(provider.getToken(credentials())).resolves.toBe(tokens[lastSettled]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("does not reuse a token cached for another installation", async () => {
    const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(tokenResponse("ghs_first", expiresAt))
      .mockResolvedValueOnce(tokenResponse("ghs_other", expiresAt));
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await provider.getToken(credentials());

    await expect(provider.getToken(credentials({ installationId: "4242" }))).resolves.toBe(
      "ghs_other",
    );
  });

  it("refreshes after the cache is cleared", async () => {
    const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(tokenResponse("ghs_first", expiresAt))
      .mockResolvedValueOnce(tokenResponse("ghs_second", expiresAt));
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await provider.getToken(credentials());
    provider.clear();

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_second");
  });

  it("drops the cached token when the rejected token matches it", async () => {
    const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(tokenResponse("ghs_first", expiresAt))
      .mockResolvedValueOnce(tokenResponse("ghs_second", expiresAt));
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await provider.getToken(credentials());
    provider.clear("ghs_first");

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_second");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a fresher cached token when an older token is rejected", async () => {
    const expiresAt = new Date(NOW_MS + 60 * 60 * 1000);
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(tokenResponse("ghs_fresh", expiresAt));
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await provider.getToken(credentials());
    provider.clear("ghs_stale");

    await expect(provider.getToken(credentials())).resolves.toBe("ghs_fresh");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

const abortableFetch = () => {
  const fetchMock = vi.fn<(_url: string, init: RequestInit) => Promise<Response>>((_url, init) => {
    const { promise, reject } = Promise.withResolvers<Response>();
    init.signal?.addEventListener("abort", () => {
      reject(new DOMException("The operation was aborted.", "AbortError"));
    });
    return promise;
  });

  return fetchMock;
};

const advanceExchangeTimeout = async (settled: Promise<unknown>): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1000);
  await settled;
};

describe("createInstallationTokenProvider: failed & timed-out exchanges", () => {
  it("reports only status & request ID when GitHub refuses the exchange", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() =>
      Promise.resolve(
        Response.json(
          { message: "A JSON web token could not be decoded" },
          { headers: { "X-GitHub-Request-Id": "request-abc" }, status: 401 },
        ),
      ),
    );
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await expect(provider.getToken(credentials())).rejects.toMatchObject({
      diagnostics: { requestId: "request-abc", status: 401 },
      name: "GitHubAppAuthError",
    });
  });

  it("retries after a failed exchange instead of caching the failure", async () => {
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(tokenResponse("ghs_retry", new Date(NOW_MS + 60 * 60 * 1000)));
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await expect(provider.getToken(credentials())).rejects.toBeInstanceOf(GitHubAppAuthError);
    await expect(provider.getToken(credentials())).resolves.toBe("ghs_retry");
  });

  it("rejects a response without a usable token or expiry", async () => {
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ expires_at: "soon", token: "ghs_x" }, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json({ expires_at: new Date(NOW_MS).toISOString() }, { status: 201 }),
      );
    const provider = createInstallationTokenProvider({ fetch: fetchMock, now: () => NOW_MS });

    await expect(provider.getToken(credentials())).rejects.toBeInstanceOf(GitHubAppAuthError);
    await expect(provider.getToken(credentials())).rejects.toBeInstanceOf(GitHubAppAuthError);
  });

  it("aborts an exchange that outlives its timeout", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = abortableFetch();
      const provider = createInstallationTokenProvider({
        fetch: fetchMock,
        now: () => NOW_MS,
        timeoutMs: 1000,
      });

      const pending = provider.getToken(credentials());
      // Marks the rejection handled until the assertion below awaits it.
      const settled = Promise.allSettled([pending]);
      // Signing runs on real crypto work, so the timer starts only once the request is sent.
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
      await advanceExchangeTimeout(settled);

      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      vi.useRealTimers();
    }
  });
});
