import type { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { progressAttachment } from "#lib/feedback/progress-attachment.js";
import { installationTokens } from "#lib/server/github-app-auth.js";
import { generateTestRsaKey } from "#lib/test-utils/rsa-test-key.js";

import { OPTIONS as handleOptions, POST as handlePost } from "./+server.js";

type WorkerEnv = typeof env;

/**
 * The adapter's `cloudflare:workers` stand-in reads bindings from this global platform proxy, which
 * the adapter installs in dev. Each call swaps in its own bindings.
 */
const cloudflarePlatform = vi.hoisted(() => {
  const platform: { env: unknown } = { env: {} };
  Object.assign(globalThis, { __sveltekit_cloudflare_platform: platform });
  return platform;
});

/** The build-time deployment flag; tests run as production unless they opt into a preview build. */
const deployment = vi.hoisted(() => ({ isProductionDeployment: true }));

vi.mock(import("#lib/server/deployment.js"), () => deployment);

const makeRequest = (
  body: unknown,
  { origin = "https://mistria.fyi" }: { origin?: string } = {},
): Request =>
  new Request("https://mistria.fyi/api/feedback", {
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    method: "POST",
  });

const makeUrl = (): URL => new URL("https://mistria.fyi/api/feedback");

const validPayload = {
  appVersion: "0.15.1 (abc1234)",
  gameDataVersion: "0.5.0",
  message: "The tomato soup recipe seems wrong",
  turnstileToken: "test-turnstile-token",
};

const callPost = async (
  request: Request,
  {
    fetchMock,
    platform,
  }: { fetchMock?: ReturnType<typeof vi.fn>; platform?: { env: WorkerEnv } } = {},
): Promise<Response> => {
  const originalFetch = globalThis.fetch;
  if (fetchMock) {
    globalThis.fetch = fetchMock as typeof globalThis.fetch;
  }

  cloudflarePlatform.env = (platform ?? mockPlatform()).env;

  try {
    const url = makeUrl();
    return await handlePost({
      request,
      url,
    } as Parameters<typeof handlePost>[0]);
  } finally {
    globalThis.fetch = originalFetch;
  }
};

const turnstileSuccessResponse = () => Response.json({ success: true }, { status: 200 });

const turnstileFailureResponse = () => Response.json({ success: false }, { status: 200 });

const INSTALLATION_TOKEN = "ghs_test_installation_token";

const installationTokenResponse = () =>
  Response.json(
    { expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), token: INSTALLATION_TOKEN },
    { status: 201 },
  );

const { privateKeyPem: testPrivateKeyPem } = await generateTestRsaKey();

const setUp = () => {
  // The installation token cache is isolate-wide, so one test's token must not leak into the next.
  installationTokens.clear();
  deployment.isProductionDeployment = true;
};

/** Every argument passed to the spied console methods, flattened for secret scanning. */
const consoleOutput = (...spies: { mock: { calls: unknown[][] } }[]): string =>
  spies
    .flatMap((spy) => spy.mock.calls)
    .map((args) =>
      args
        .map((arg) =>
          arg instanceof Error
            ? `${arg.name}: ${arg.message} ${arg.stack ?? ""}`
            : JSON.stringify(arg),
        )
        .join(" "),
    )
    .join("\n");

const expectNoSecrets = (output: string): void => {
  const [, keyBody] = testPrivateKeyPem.split("\n");

  for (const secret of [
    keyBody,
    "-----BEGIN",
    INSTALLATION_TOKEN,
    "ghp_test_token",
    "test-turnstile-secret",
  ]) {
    expect(output).not.toContain(secret);
  }

  // A JWT is three base64url segments, & an App JWT's header always starts with `eyJ`.
  expect(output).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/u);
};

const countCalls = (
  fetchMock: ReturnType<typeof vi.fn>,
  matches: (url: string) => boolean,
): number => fetchMock.mock.calls.filter((args: unknown[]) => matches(String(args[0]))).length;

const isExchange = (url: string) => url.endsWith("/access_tokens");
const isIssue = (url: string) => url.endsWith("/issues");

const githubSuccessResponse = () =>
  Response.json(
    {
      html_url: "PR 99 (private beta)",
      number: 99,
    },
    { status: 201 },
  );

const getGitHubCall = (
  fetchMock: ReturnType<typeof vi.fn>,
): [url: string, options: RequestInit] => {
  const call = fetchMock.mock.calls.find(
    (args: unknown[]) => typeof args[0] === "string" && args[0].endsWith("/issues"),
  );
  if (!call) {
    throw new Error("No GitHub API call found");
  }
  return call as [string, RequestInit];
};

const mockGitHubFailure = (status: number) =>
  routingFetchMock({
    github: Response.json({ message: "error" }, { status }),
  });

const mockGitHubSuccess = () => routingFetchMock();

const mockPlatform = (overrides?: {
  env?: Partial<WorkerEnv>;
  kvPutFail?: boolean;
  turnstileSecretMissing?: boolean;
}): {
  env: WorkerEnv;
} => ({
  env: {
    FEEDBACK_EMAIL_STORE: {
      put:
        overrides?.kvPutFail === true
          ? vi.fn<() => Promise<never>>().mockRejectedValue(new Error("KV write failed"))
          : vi.fn<() => Promise<undefined>>().mockResolvedValue(undefined),
    } as unknown as { env: WorkerEnv }["env"]["FEEDBACK_EMAIL_STORE"],
    GITHUB_APP_ID: "123456",
    GITHUB_APP_INSTALLATION_ID: "7890",
    GITHUB_APP_PRIVATE_KEY: testPrivateKeyPem,
    TURNSTILE_SECRET_KEY: overrides?.turnstileSecretMissing === true ? "" : "test-turnstile-secret",
    ...overrides?.env,
  },
});

const routingFetchMock = (
  overrides: { github?: Response; installationToken?: Response; turnstile?: Response } = {},
): ReturnType<typeof vi.fn> =>
  vi.fn<(url: string) => Promise<Response>>((url) => {
    if (typeof url === "string" && url.includes("turnstile")) {
      return Promise.resolve(overrides.turnstile ?? turnstileSuccessResponse());
    }
    if (typeof url === "string" && url.endsWith("/access_tokens")) {
      return Promise.resolve(overrides.installationToken ?? installationTokenResponse());
    }
    return Promise.resolve(overrides.github ?? githubSuccessResponse());
  });

const isTurnstile = (url: unknown) => typeof url === "string" && url.includes("turnstile");
const isTurnstileCall = ([url]: unknown[]) => isTurnstile(url);
const isGitHubCall = ([url]: unknown[]) => typeof url === "string" && url.includes("github");

const failFetch = () => Promise.reject(new TypeError("fetch failed"));

const failIssueRequest = async (url: string): Promise<Response> => {
  if (isTurnstile(url)) {
    return turnstileSuccessResponse();
  }
  if (isExchange(url)) {
    return installationTokenResponse();
  }
  return failFetch();
};

const failTurnstileRequest = async (url: string): Promise<Response> => {
  if (isTurnstile(url)) {
    return failFetch();
  }
  return githubSuccessResponse();
};

const failExchangeRequest = async (url: string): Promise<Response> => {
  if (isTurnstile(url)) {
    return turnstileSuccessResponse();
  }
  return failFetch();
};

const rejectIssuesUntilEnabled = () => {
  let allowsIssues = false;
  const enableIssues = () => {
    allowsIssues = true;
  };
  const fetchMock = vi.fn<(url: string) => Promise<Response>>((url) => {
    if (isTurnstile(url)) {
      return Promise.resolve(turnstileSuccessResponse());
    }
    if (isExchange(url)) {
      return Promise.resolve(installationTokenResponse());
    }
    return Promise.resolve(
      allowsIssues
        ? githubSuccessResponse()
        : Response.json({ message: "Bad credentials" }, { status: 401 }),
    );
  });
  return { enableIssues, fetchMock };
};

const MAX_BODY_BYTES = 65_536;
const syncEvent = (id: string) => ({
  farmHash: null,
  gameVersion: null,
  outcome: "applied",
  policies: [],
  unknownFields: [
    { field: "almanac", ids: [id, ...Array.from({ length: 19 }, () => "x".repeat(40))] },
  ],
});
const longSyncLog = (events: number) => ({
  appBuild: "build",
  events: Array.from({ length: events }, (_value, index) => syncEvent(`event_${String(index)}`)),
  lane: "manual",
  protocolVersion: 1,
});
/** Fills a list so the compact JSON comes to about `bytes`. */
const filledSaveData = (bytes: number) => ({
  almanac: Array.from({ length: Math.floor(bytes / 14) }, () => "item_000000"),
});
const fileIssue = async (payload: Record<string, unknown>): Promise<string> => {
  const fetchMock = mockGitHubSuccess();
  const response = await callPost(makeRequest({ ...validPayload, ...payload }), { fetchMock });

  expect(response.status).toBe(200);

  const [, options] = getGitHubCall(fetchMock);
  return (JSON.parse(options.body as string) as { body: string }).body;
};
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const fenced = (body: string, heading: string): unknown => {
  const section = body.slice(body.indexOf(heading));
  const start = section.indexOf("```json\n") + "```json\n".length;
  return JSON.parse(section.slice(start, section.indexOf("\n```", start)));
};

describe("/api/feedback progress field redaction", () => {
  beforeEach(setUp);

  it("excludes unclassified progress and provenance fields from older clients", async () => {
    const body = await fileIssue({
      saveData: {
        futureField: { characterName: "private-character" },
        provenance: { renown: { farmName: "private-farm", source: "save" } },
        renown: 7,
      },
    });

    expect(fenced(body, "<summary>Save data")).toStrictEqual({
      provenance: { renown: { source: "save" } },
      renown: 7,
    });
  });
});

describe("/api/feedback fitting GitHub's issue body limit: size & progress redaction", () => {
  beforeEach(setUp);

  it("redacts playtimes a tab on an older build still sends, & tolerates odd shapes", async () => {
    const body = await fileIssue({
      saveData: {
        lastSavePlaytime: 4321,
        provenance: { odd: "shape", renown: { playtime: 4321, source: "save" } },
        renown: 7,
      },
    });

    expect(body).not.toContain("4321");
    expect(fenced(body, "<summary>Save data")).toStrictEqual({
      lastSavePlaytime: "[redacted]",
      provenance: { odd: {}, renown: { playtime: "[redacted]", source: "save" } },
      renown: 7,
    });
  });

  it("rejects unbounded selected-element extras before contacting GitHub", async () => {
    const fetchMock = mockGitHubSuccess();
    const detail = "x".repeat(70_000);

    await expect(
      callPost(
        makeRequest({
          ...validPayload,
          selectedElement: {
            category: "almanac-item",
            displayName: "Turnip",
            extra: { detail },
            page: "/almanac",
          },
        }),
        { fetchMock },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a final oversized body even when an attachment has an unexpected scalar shape", async () => {
    const fetchMock = mockGitHubSuccess();

    const request = makeRequest({
      ...validPayload,
      message: "漢".repeat(5000),
      saveData: { almanac: "x".repeat(50 * 1024 - 32) },
    });

    await expect(callPost(request, { fetchMock })).rejects.toMatchObject({ status: 400 });
    expect(countCalls(fetchMock, isIssue)).toBe(0);
  });

  it("summarizes an older client’s provenance when redaction would exceed the byte limit", async () => {
    const saveData = {
      provenance: Object.fromEntries(
        Array.from({ length: 1110 }, (_value, index) => [
          `almanac/${String(index)}`,
          { playtime: 0, source: "save" },
        ]),
      ),
    };

    expect(bytes(JSON.stringify(saveData))).toBeLessThan(50 * 1024);

    const body = await fileIssue({ message: "m".repeat(5000), saveData });

    expect(fenced(body, "<summary>Save data")).toStrictEqual({
      provenance: {
        byField: { almanac: { save: 1110 } },
        count: 1110,
        summarized: true,
      },
    });
  });

  it("fits summarized progress, a maximum message, & a full sync log together", async () => {
    const data = progressAttachment({
      almanac: Array.from(
        { length: 5000 },
        (_value, index) => `long_game_item_identifier_${String(index)}`,
      ),
      museum: Array.from(
        { length: 800 },
        (_value, index) => `museum_item_identifier_${String(index)}`,
      ),
      provenance: Object.fromEntries(
        Array.from({ length: 4000 }, (_value, index) => [
          `almanac/${String(index)}`,
          { source: "save" },
        ]),
      ),
    });
    const log = longSyncLog(20);
    for (const event of log.events) {
      event.unknownFields[0].ids = event.unknownFields[0].ids.map((id) => id.padEnd(50, "x"));
    }

    expect(bytes(JSON.stringify(log))).toBeGreaterThan(23 * 1024);
    expect(bytes(JSON.stringify(log))).toBeLessThanOrEqual(24 * 1024);

    const body = await fileIssue({ message: "m".repeat(5000), saveData: data, syncLog: log });

    expect(bytes(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);
    expect(fenced(body, "<summary>Save data")).toStrictEqual(data);
    expect(fenced(body, "<summary>Sync log")).toStrictEqual(log);
  });
});

const fileIssueWithCompactAttachments = async () => {
  const log = longSyncLog(20);

  expect(bytes(JSON.stringify(log, undefined, 2))).toBeLessThan(MAX_BODY_BYTES);

  const data = filledSaveData(30_000);
  const pretty =
    JSON.stringify(data, undefined, 2).length + JSON.stringify(log, undefined, 2).length;

  expect(pretty).toBeGreaterThan(MAX_BODY_BYTES);

  const body = await fileIssue({ saveData: data, syncLog: log });
  return { body, data, log };
};

const fileIssueWithOversizedSyncLog = async () => {
  const log = longSyncLog(20);
  for (const event of log.events) {
    event.unknownFields[0].ids = event.unknownFields[0].ids.map((id) => id.padEnd(50, "x"));
  }
  const data = filledSaveData(32_000);

  expect(
    bytes(JSON.stringify(data)) + bytes(JSON.stringify(log)) + bytes("漢".repeat(5000)),
  ).toBeGreaterThan(MAX_BODY_BYTES);

  const body = await fileIssue({
    message: "漢".repeat(5000),
    saveData: data,
    syncLog: log,
  });
  return { body, data, log };
};

describe("/api/feedback fitting GitHub's issue body limit: sync log compaction", () => {
  beforeEach(setUp);

  it("keeps attachments pretty-printed when they fit", async () => {
    const body = await fileIssue({ saveData: { renown: 7 }, syncLog: longSyncLog(2) });

    expect(body).toContain('\n  "renown": 7\n');
    expect(body).toContain('\n  "appBuild": "build",\n');
    expect(body).not.toContain("left out");
  });

  it("compacts before giving up any events", async () => {
    const { body, data, log } = await fileIssueWithCompactAttachments();

    expect(bytes(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);
    expect(body).not.toContain("left out");
    expect(fenced(body, "<summary>Sync log")).toStrictEqual(log);
    expect(fenced(body, "<summary>Save data")).toStrictEqual(progressAttachment(data));
  });

  it("gives up the oldest events when compacting isn't enough", async () => {
    const { body, data, log } = await fileIssueWithOversizedSyncLog();

    expect(bytes(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);

    const kept = fenced(body, "<summary>Sync log") as typeof log;
    const omitted = log.events.length - kept.events.length;

    expect(omitted).toBeGreaterThan(0);
    expect(kept.events).toStrictEqual(log.events.slice(omitted));
    expect(body).toContain(`Older events left out to fit the issue: ${String(omitted)}`);
    expect(fenced(body, "<summary>Save data")).toStrictEqual(progressAttachment(data));
  });
});

const submitFeedbackAndCheckIssueUrl = async () => {
  const fetchMock = mockGitHubSuccess();
  const request = makeRequest(validPayload);
  const response = await callPost(request, { fetchMock, platform: mockPlatform() });

  expect(response.status).toBe(200);

  const data = (await response.json()) as { issueUrl: string };

  expect(data).toStrictEqual({ issueUrl: "PR 99 (private beta)" });

  return fetchMock;
};

const submitFeedbackWithEmail = async () => {
  const fetchMock = mockGitHubSuccess();
  const request = makeRequest({ ...validPayload, email: "user@example.com" });
  const kvPut = vi.fn<() => Promise<undefined>>().mockResolvedValue(undefined);
  const platform = mockPlatform();
  (platform.env.FEEDBACK_EMAIL_STORE as unknown as { put: typeof kvPut }).put = kvPut;
  await callPost(request, { fetchMock, platform });
  return { fetchMock, kvPut };
};

const fileFeedbackAboutTomatoSoup = async () => {
  const fetchMock = mockGitHubSuccess();

  const request = makeRequest({
    ...validPayload,
    selectedElement: {
      category: "recipe",
      displayName: "Tomato Soup",
      entityId: "tomato_soup",
      extra: { cookbook: "Mistrian Kitchen", level: 2 },
      page: "/recipes",
    },
  });

  await callPost(request, { fetchMock, platform: mockPlatform() });

  const [, options] = getGitHubCall(fetchMock);

  const issue = JSON.parse(options.body as string) as { body: string; title: string };
  return issue;
};

describe("/api/feedback issue contents", () => {
  beforeEach(setUp);

  it("validates and formats an opted-in sync log, with production gated off", async () => {
    const syncLog = {
      appBuild: "build-123",
      events: [
        {
          farmHash: null,
          gameVersion: null,
          outcome: "unreadable",
          policies: [],
          unknownFields: [],
        },
        ...(["code-renewed", "uploaded", "upload-unreachable"] as const).map((outcome) => ({
          farmHash: null,
          gameVersion: null,
          outcome,
          policies: [],
          unknownFields: [],
        })),
      ],
      lane: "following",
      protocolVersion: 1,
    };
    const fetchMock = mockGitHubSuccess();
    await callPost(makeRequest({ ...validPayload, syncLog }), { fetchMock });
    const [, options] = getGitHubCall(fetchMock);
    const issue = JSON.parse(options.body as string) as { body: string };

    expect(issue.body).toContain("<summary>Sync log");
    expect(issue.body).toContain('"outcome": "unreadable"');
    expect(issue.body).toContain('"outcome": "upload-unreachable"');
    await expect(
      callPost(makeRequest({ ...validPayload, syncLog: { ...syncLog, key: "secret" } })),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("creates an issue and returns the URL on valid submission", async () => {
    const fetchMock = await submitFeedbackAndCheckIssueUrl();

    const [url, options] = getGitHubCall(fetchMock);

    expect(url).toContain("/repos/mrh-is/mistria-fyi/issues");

    const body = JSON.parse(options.body as string) as {
      body: string;
      labels: string[];
      title: string;
    };

    expect(body.title).toBe("[Feedback] The tomato soup recipe seems wrong");
    expect(body.labels).toStrictEqual(["user feedback"]);
    expect(new Headers(options.headers).get("User-Agent")).toBe("Mistria-Field-Guide-Feedback");
  });

  it("includes email note in issue body when email provided", async () => {
    const { fetchMock, kvPut } = await submitFeedbackWithEmail();

    const [, options] = getGitHubCall(fetchMock);
    const body = JSON.parse(options.body as string) as { body: string };

    expect(body.body).toContain("\u{1F4E7} Contact email provided");
    expect(body.body).not.toContain("user@example.com");
    expect(kvPut).toHaveBeenCalledWith("99", expect.stringContaining("user@example.com"), {
      expirationTtl: 7_776_000,
    });
  });

  it("escapes @-mentions in user-written text so feedback can't notify GitHub users", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({
      ...validPayload,
      message: "cc @octocat and @mrh-is/maintainers",
      selectedElement: {
        category: "recipe",
        displayName: "@octocat",
        page: "/recipes",
      },
    });
    await callPost(request, { fetchMock, platform: mockPlatform() });

    const [, options] = getGitHubCall(fetchMock);
    const issue = JSON.parse(options.body as string) as { body: string };

    expect(issue.body).toContain(String.raw`cc \@octocat and \@mrh-is/maintainers`);
    expect(issue.body).toContain(String.raw`- **Name:** \@octocat`);
    expect(issue.body).not.toMatch(/(?<!\\)@/u);
  });

  it("puts the selected recipe in the issue title", async () => {
    const issue = await fileFeedbackAboutTomatoSoup();

    expect(issue.title).toBe("[Feedback] recipe: Tomato Soup");
  });

  it("includes selected element identity & extras in the issue body", async () => {
    const issue = await fileFeedbackAboutTomatoSoup();

    expect(issue.body).toContain("**Selected element**");

    expect(issue.body).toContain(String.raw`- **ID:** tomato\_soup`);

    expect(issue.body).toContain("- **Page:** /recipes");

    expect(issue.body).toContain("- **level:** 2");

    expect(issue.body).toContain("- **cookbook:** Mistrian Kitchen");
  });
});

describe("/api/feedback optional data & element validation", () => {
  beforeEach(setUp);

  it.each([
    ["missing category", { displayName: "Tomato Soup", page: "/recipes" }],
    ["unknown category", { category: "Recipes", displayName: "Tomato Soup", page: "/recipes" }],
    ["empty display name", { category: "recipe", displayName: " ", page: "/recipes" }],
    ["long page", { category: "recipe", displayName: "Tomato Soup", page: `/${"x".repeat(200)}` }],
    [
      "long entity ID",
      {
        category: "recipe",
        displayName: "Tomato Soup",
        entityId: "x".repeat(101),
        page: "/recipes",
      },
    ],
    [
      "too many extra keys",
      {
        category: "recipe",
        displayName: "Tomato Soup",
        extra: Object.fromEntries(
          Array.from({ length: 11 }, (_value, index) => [`key${index}`, index]),
        ),
        page: "/recipes",
      },
    ],
    [
      "nested extra value",
      {
        category: "recipe",
        displayName: "Tomato Soup",
        extra: { nested: { value: true } },
        page: "/recipes",
      },
    ],
    [
      "unknown field",
      {
        category: "recipe",
        displayName: "Tomato Soup",
        page: "/recipes",
        privateData: "nope",
      },
    ],
  ])("returns 400 for selected element with %s", async (_name, selectedElement) => {
    const request = makeRequest({ ...validPayload, selectedElement });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("includes a details block when saveData is provided", async () => {
    const fetchMock = mockGitHubSuccess();
    const saveData = { almanac: ["item_a", "item_b"], renown: 3 };
    const request = makeRequest({ ...validPayload, saveData });
    await callPost(request, { fetchMock, platform: mockPlatform() });

    const [, options] = getGitHubCall(fetchMock);
    const issue = JSON.parse(options.body as string) as { body: string };

    expect(issue.body).toContain("<details>");
    expect(issue.body).toContain("Save data (user-provided progress snapshot)");
    expect(issue.body).toContain('"almanac"');
    expect(issue.body).toContain('"item_a"');
  });

  it("omits the details block when saveData is absent", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest(validPayload);
    await callPost(request, { fetchMock, platform: mockPlatform() });

    const [, options] = getGitHubCall(fetchMock);
    const issue = JSON.parse(options.body as string) as { body: string };

    expect(issue.body).not.toContain("<details>");
  });
});

describe("/api/feedback request validation", () => {
  beforeEach(setUp);

  it("returns 400 for non-object saveData", async () => {
    const request = makeRequest({ ...validPayload, saveData: "not an object" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for array saveData", async () => {
    const request = makeRequest({ ...validPayload, saveData: [1, 2, 3] });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for saveData exceeding 50 KB", async () => {
    const saveData = { big: "x".repeat(51 * 1024) };
    const request = makeRequest({ ...validPayload, saveData });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for missing message", async () => {
    const request = makeRequest({ appVersion: "1.0", gameDataVersion: "1.0" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for empty message", async () => {
    const request = makeRequest({ ...validPayload, message: "   " });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for message exceeding max length", async () => {
    const request = makeRequest({ ...validPayload, message: "x".repeat(5001) });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for missing appVersion", async () => {
    const request = makeRequest({ gameDataVersion: "1.0", message: "hi" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for missing gameDataVersion", async () => {
    const request = makeRequest({ appVersion: "1.0", message: "hi" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 for invalid email format", async () => {
    const request = makeRequest({ ...validPayload, email: "not-an-email" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });
});

describe("/api/feedback payload size", () => {
  beforeEach(setUp);

  it("rejects a payload larger than 100 KB before calling GitHub", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({ ...validPayload, ignored: "x".repeat(100 * 1024) });

    await expect(callPost(request, { fetchMock })).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("/api/feedback GitHub failures", () => {
  beforeEach(setUp);

  it("returns 503 when GitHub API returns 401", async () => {
    const request = makeRequest(validPayload);

    await expect(
      callPost(request, { fetchMock: mockGitHubFailure(401), platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("returns 503 when GitHub API returns 403", async () => {
    const request = makeRequest(validPayload);

    await expect(
      callPost(request, { fetchMock: mockGitHubFailure(403), platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("logs sanitized GitHub failure diagnostics", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
    const fetchMock = routingFetchMock({
      github: Response.json(
        {
          message: "Resource not accessible by personal access token\nwith extra detail",
        },
        {
          headers: {
            "X-Accepted-GitHub-Permissions": "issues=write",
            "X-GitHub-Request-Id": "request-123",
          },
          status: 403,
        },
      ),
    });
    const request = makeRequest(validPayload);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 503,
    });
    expect(consoleError).toHaveBeenCalledWith("GitHub API error", {
      acceptedPermissions: "issues=write",
      message: "Resource not accessible by personal access token with extra detail",
      requestId: "request-123",
      status: 403,
    });
  });

  it("returns 503 when the GitHub request fails", async () => {
    const request = makeRequest(validPayload);
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(failIssueRequest);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 503,
    });
  });
});

describe("/api/feedback email storage", () => {
  beforeEach(setUp);

  it("reports emailSaved: true when KV write succeeds", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({ ...validPayload, email: "user@example.com" });
    const response = await callPost(request, { fetchMock, platform: mockPlatform() });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { emailSaved?: boolean; issueUrl: string };

    expect(data.emailSaved).toBe(true);
    expect(data.issueUrl).toBe("PR 99 (private beta)");
  });

  it("reports emailSaved: false when KV write fails", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({ ...validPayload, email: "user@example.com" });
    const platform = mockPlatform({ kvPutFail: true });
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const response = await callPost(request, { fetchMock, platform });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { emailSaved?: boolean; issueUrl: string };

    expect(data.emailSaved).toBe(false);
  });

  it("reports emailSaved: false when KV binding is missing", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({ ...validPayload, email: "user@example.com" });
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const platform = mockPlatform({ env: { FEEDBACK_EMAIL_STORE: undefined } });

    const response = await callPost(request, { fetchMock, platform });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { emailSaved?: boolean; issueUrl: string };

    expect(data.emailSaved).toBe(false);
  });

  it("omits emailSaved when no email is provided", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest(validPayload);
    const response = await callPost(request, { fetchMock, platform: mockPlatform() });

    expect(response.status).toBe(200);

    const data = (await response.json()) as { emailSaved?: boolean; issueUrl: string };

    expect(data.emailSaved).toBeUndefined();
  });
});

describe("/api/feedback title length & Turnstile", () => {
  beforeEach(setUp);

  it("truncates long messages in the issue title", async () => {
    const longMessage =
      "This is a very long feedback message that definitely exceeds eighty characters and should be truncated at a word boundary";
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest({ ...validPayload, message: longMessage });
    await callPost(request, { fetchMock, platform: mockPlatform() });

    const [, options] = getGitHubCall(fetchMock);
    const body = JSON.parse(options.body as string) as { title: string };

    expect(body.title.length).toBeLessThanOrEqual(100);
    expect(body.title).toMatch(/…$/u);
    expect(body.title).toMatch(/^\[Feedback\] /u);
  });

  it("returns 400 when turnstileToken is missing", async () => {
    const { turnstileToken: _turnstileToken, ...payloadWithoutToken } = validPayload;
    const request = makeRequest(payloadWithoutToken);

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 403 when Turnstile verification fails", async () => {
    const fetchMock = routingFetchMock({ turnstile: turnstileFailureResponse() });
    const request = makeRequest(validPayload);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 403,
    });
  });

  it.each([[null], [{}], [{ success: "true" }]])(
    "returns 503 when Turnstile answers with %j",
    async (answer) => {
      const fetchMock = routingFetchMock({ turnstile: Response.json(answer) });
      const request = makeRequest(validPayload);

      await expect(
        callPost(request, { fetchMock, platform: mockPlatform() }),
      ).rejects.toMatchObject({ status: 503 });
    },
  );

  it("returns 503 when Turnstile verification request fails", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(failTurnstileRequest);
    const request = makeRequest(validPayload);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 503,
    });
  });

  it("sends the turnstile token and secret to the verification endpoint", async () => {
    const fetchMock = mockGitHubSuccess();
    const request = makeRequest(validPayload);
    await callPost(request, { fetchMock, platform: mockPlatform() });

    const turnstileCall = fetchMock.mock.calls.find(isTurnstileCall);

    expect(turnstileCall).toBeDefined();

    const [, turnstileOptions] = turnstileCall as [string, RequestInit];
    const body = JSON.parse(turnstileOptions.body as string) as {
      response: string;
      secret: string;
    };

    expect(body.response).toBe("test-turnstile-token");
    expect(body.secret).toBe("test-turnstile-secret");
  });
});

describe("/api/feedback Turnstile token validation", () => {
  beforeEach(setUp);

  it("returns 400 when turnstileToken is empty", async () => {
    const request = makeRequest({ ...validPayload, turnstileToken: "" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 400 when turnstileToken is not a string", async () => {
    const request = makeRequest({ ...validPayload, turnstileToken: 12_345 });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });

  it("returns 503 when siteverify returns non-2xx", async () => {
    const fetchMock = routingFetchMock({
      turnstile: new Response("Internal Server Error", { status: 500 }),
    });
    const request = makeRequest(validPayload);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 503,
    });
  });

  it("does not call GitHub when Turnstile verification fails", async () => {
    const fetchMock = routingFetchMock({ turnstile: turnstileFailureResponse() });
    const request = makeRequest(validPayload);

    await expect(callPost(request, { fetchMock, platform: mockPlatform() })).rejects.toMatchObject({
      status: 403,
    });

    const githubCall = fetchMock.mock.calls.find(isGitHubCall);

    expect(githubCall).toBeUndefined();
  });
});

describe("/api/feedback request origin & content type", () => {
  beforeEach(setUp);

  it("rejects cross-origin requests", async () => {
    const request = makeRequest(validPayload, { origin: "https://evil.com" });

    await expect(callPost(request)).rejects.toMatchObject({ status: 403 });
  });

  it("returns 400 for non-JSON content type", async () => {
    const request = new Request("https://mistria.fyi/api/feedback", {
      body: "hello",
      headers: { "Content-Type": "text/plain", Origin: "https://mistria.fyi" },
      method: "POST",
    });

    await expect(callPost(request)).rejects.toMatchObject({ status: 400 });
  });
});

describe("/api/feedback GitHub installation tokens", () => {
  beforeEach(setUp);

  it("files the issue with an App installation token when the App is configured", async () => {
    const fetchMock = routingFetchMock();
    const response = await callPost(makeRequest(validPayload), {
      fetchMock,
      platform: mockPlatform(),
    });

    expect(response.status).toBe(200);

    const exchangeCall = fetchMock.mock.calls.find((args: unknown[]) =>
      isExchange(String(args[0])),
    ) as [string, RequestInit] | undefined;

    expect(exchangeCall?.[0]).toBe("https://api.github.com/app/installations/7890/access_tokens");

    const [, options] = getGitHubCall(fetchMock);

    expect(new Headers(options.headers).get("Authorization")).toBe(`Bearer ${INSTALLATION_TOKEN}`);
  });

  it("uses the App even if an obsolete personal token binding remains", async () => {
    const fetchMock = routingFetchMock();
    const platform = mockPlatform();
    Object.assign(platform.env, { GITHUB_FEEDBACK_TOKEN: "ghp_test_token" });
    await callPost(makeRequest(validPayload), { fetchMock, platform });

    const [, options] = getGitHubCall(fetchMock);

    expect(new Headers(options.headers).get("Authorization")).toBe(`Bearer ${INSTALLATION_TOKEN}`);
  });

  it("reuses the cached installation token across requests", async () => {
    const fetchMock = mockGitHubSuccess();

    await callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() });
    await callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() });

    expect(countCalls(fetchMock, isExchange)).toBe(1);
    expect(countCalls(fetchMock, isIssue)).toBe(2);
  });

  it("drops the cached installation token when GitHub rejects it", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const { enableIssues, fetchMock } = rejectIssuesUntilEnabled();

    await expect(
      callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });

    enableIssues();
    const response = await callPost(makeRequest(validPayload), {
      fetchMock,
      platform: mockPlatform(),
    });

    expect(response.status).toBe(200);
    expect(countCalls(fetchMock, isExchange)).toBe(2);
  });
});

describe("/api/feedback GitHub credential options", () => {
  beforeEach(setUp);

  describe.each(["GITHUB_APP_ID", "GITHUB_APP_INSTALLATION_ID", "GITHUB_APP_PRIVATE_KEY"] as const)(
    "%s configuration",
    (name) => {
      it.each([undefined, "", " \n "])(
        "returns 503 for missing or blank value %j even with an obsolete personal token",
        async (value) => {
          const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
          const fetchMock = routingFetchMock();
          const platform = mockPlatform({ env: { [name]: value } });
          Object.assign(platform.env, { GITHUB_FEEDBACK_TOKEN: "ghp_test_token" });

          await expect(
            callPost(makeRequest(validPayload), { fetchMock, platform }),
          ).rejects.toMatchObject({ status: 503 });

          expect(consoleError).toHaveBeenCalledWith(
            `GitHub credentials are not configured: missing ${name}`,
          );
          expect(countCalls(fetchMock, (url) => new URL(url).host === "api.github.com")).toBe(0);

          expectNoSecrets(consoleOutput(consoleError));
        },
      );
    },
  );

  it("returns 503 naming only the missing variables when no credentials exist", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
    const fetchMock = routingFetchMock();

    await expect(
      callPost(makeRequest(validPayload), {
        fetchMock,
        platform: mockPlatform({
          env: {
            GITHUB_APP_ID: undefined,
            GITHUB_APP_INSTALLATION_ID: undefined,
            GITHUB_APP_PRIVATE_KEY: undefined,
          },
        }),
      }),
    ).rejects.toMatchObject({ status: 503 });

    expect(consoleError).toHaveBeenCalledWith(
      "GitHub credentials are not configured: missing GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY",
    );
    expect(countCalls(fetchMock, (url) => new URL(url).host === "api.github.com")).toBe(0);
  });
});

describe("/api/feedback GitHub token exchange failures", () => {
  beforeEach(setUp);

  it("returns 503 & logs only status & request ID when the token exchange fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
    const consoleWarn = vi.spyOn(console, "warn").mockReturnValue(undefined);
    const fetchMock = routingFetchMock({
      installationToken: Response.json(
        { message: "A JSON web token could not be decoded" },
        { headers: { "X-GitHub-Request-Id": "request-456" }, status: 401 },
      ),
    });

    await expect(
      callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });

    expect(consoleError).toHaveBeenCalledWith("GitHub App token exchange failed", {
      requestId: "request-456",
      status: 401,
    });
    expect(countCalls(fetchMock, isIssue)).toBe(0);

    expectNoSecrets(consoleOutput(consoleError, consoleWarn));
  });

  it("does not create an issue when the App exchange fails with a server error", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const fetchMock = routingFetchMock({
      installationToken: Response.json({}, { status: 500 }),
    });

    await expect(
      callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });
    expect(countCalls(fetchMock, isIssue)).toBe(0);
  });

  it("returns 503 without echoing key material when the private key is unusable", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
    const pkcs1 = testPrivateKeyPem.replaceAll("PRIVATE KEY", "RSA PRIVATE KEY");
    const fetchMock = routingFetchMock();

    await expect(
      callPost(makeRequest(validPayload), {
        fetchMock,
        platform: mockPlatform({ env: { GITHUB_APP_PRIVATE_KEY: pkcs1 } }),
      }),
    ).rejects.toMatchObject({ status: 503 });

    expect(consoleError).toHaveBeenCalledWith(
      expect.stringMatching(/^GitHub App authentication failed: .*PKCS#8/u),
    );
    expect(countCalls(fetchMock, (url) => new URL(url).host === "api.github.com")).toBe(0);

    expectNoSecrets(consoleOutput(consoleError));
  });

  it("returns 503 without logging the error when the token exchange request throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockReturnValue(undefined);
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(failExchangeRequest);

    await expect(
      callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 503 });
    expect(consoleError).toHaveBeenCalledWith("GitHub App token exchange request failed");

    expectNoSecrets(consoleOutput(consoleError));
  });
});

const previewFeedbackWithEmail = async () => {
  const consoleInfo = vi.spyOn(console, "info").mockReturnValue(undefined);
  const fetchMock = routingFetchMock();
  const platform = mockPlatform();
  const response = await callPost(makeRequest({ ...validPayload, email: "user@example.com" }), {
    fetchMock,
    platform,
  });
  return { consoleInfo, fetchMock, platform, response };
};

const expectPreviewOnlyVerifiesTurnstile = (
  fetchMock: ReturnType<typeof routingFetchMock>,
  platform: { env: WorkerEnv },
) => {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0]?.[0])).toContain("turnstile");
  expect(platform.env.FEEDBACK_EMAIL_STORE?.put).not.toHaveBeenCalled();
};

describe("/api/feedback on a preview build", () => {
  beforeEach(() => {
    setUp();
    deployment.isProductionDeployment = false;
  });

  it("verifies Turnstile, then returns a dry run without filing an issue or storing the email", async () => {
    const { consoleInfo, fetchMock, platform, response } = await previewFeedbackWithEmail();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({ dryRun: true });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://mistria.fyi");

    expectPreviewOnlyVerifiesTurnstile(fetchMock, platform);

    expect(consoleInfo).toHaveBeenCalledWith("Feedback dry run: no issue filed");
    expect(consoleOutput(consoleInfo)).not.toContain("user@example.com");
  });

  it("skips Turnstile verification when the preview has no secret", async () => {
    vi.spyOn(console, "info").mockReturnValue(undefined);
    const fetchMock = routingFetchMock();
    const response = await callPost(makeRequest(validPayload), {
      fetchMock,
      platform: mockPlatform({
        env: {
          GITHUB_APP_ID: undefined,
          GITHUB_APP_INSTALLATION_ID: undefined,
          GITHUB_APP_PRIVATE_KEY: undefined,
        },
        turnstileSecretMissing: true,
      }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({ dryRun: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still rejects a failed Turnstile check", async () => {
    const fetchMock = routingFetchMock({ turnstile: turnstileFailureResponse() });

    await expect(
      callPost(makeRequest(validPayload), { fetchMock, platform: mockPlatform() }),
    ).rejects.toMatchObject({ status: 403 });
    expect(countCalls(fetchMock, (url) => new URL(url).host === "api.github.com")).toBe(0);
  });

  it("still validates the payload & Turnstile token", async () => {
    const fetchMock = routingFetchMock();

    await expect(
      callPost(makeRequest({ ...validPayload, message: "" }), { fetchMock }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      callPost(makeRequest({ ...validPayload, turnstileToken: "" }), { fetchMock }),
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still rejects cross-origin requests", async () => {
    await expect(
      callPost(makeRequest(validPayload, { origin: "https://evil.com" }), {
        fetchMock: routingFetchMock(),
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

const postOnProductionFromPreviewHost = async () => {
  const fetchMock = routingFetchMock();
  const request = new Request("https://preview-mistria-fyi.example.workers.dev/api/feedback", {
    body: JSON.stringify({ ...validPayload, dryRun: true }),
    headers: {
      "CF-Pages-Branch": "preview",
      "Content-Type": "application/json",
      Origin: "https://preview-mistria-fyi.example.workers.dev",
      "X-Dry-Run": "1",
    },
    method: "POST",
  });
  cloudflarePlatform.env = mockPlatform().env;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as typeof globalThis.fetch;

  let response: Response;
  try {
    response = await handlePost({
      request,
      url: new URL(request.url),
    } as Parameters<typeof handlePost>[0]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  return { fetchMock, response };
};

describe("/api/feedback on a production build", () => {
  beforeEach(setUp);

  it("files the issue even when the request asks for a dry run or comes from a preview host", async () => {
    const { fetchMock, response } = await postOnProductionFromPreviewHost();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({ issueUrl: "PR 99 (private beta)" });
    expect(countCalls(fetchMock, isIssue)).toBe(1);
  });
});

describe("/api/feedback preflight requests", () => {
  beforeEach(setUp);

  it("returns CORS headers", async () => {
    const request = new Request("https://mistria.fyi/api/feedback", {
      headers: { Origin: "https://mistria.fyi" },
      method: "OPTIONS",
    });
    const response = await handleOptions({ request, url: makeUrl() } as Parameters<
      typeof handleOptions
    >[0]);

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://mistria.fyi");
  });

  it("rejects cross-origin preflight requests", () => {
    const request = new Request("https://mistria.fyi/api/feedback", {
      headers: { Origin: "https://evil.com" },
      method: "OPTIONS",
    });

    expect(() =>
      handleOptions({ request, url: makeUrl() } as Parameters<typeof handleOptions>[0]),
    ).toThrow(expect.objectContaining({ status: 403 }));
  });
});
