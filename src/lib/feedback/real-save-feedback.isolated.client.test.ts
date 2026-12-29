import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { safeParse } from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import type { SaveBundle } from "#lib/engine/import-save.js";
import { extractSave, unpackSavFile } from "#lib/engine/import-save.js";
import { isSaveSection } from "#lib/engine/save-bundle.js";
import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";
import type { SyncApplyOutcome } from "#lib/stores/user-state.svelte.js";
import type { ReadSave } from "#lib/sync/read-save.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { mutableCopy } from "#lib/utils/mutable.js";

import { MAX_PROGRESS_ATTACHMENT_BYTES, progressAttachment } from "./progress-attachment.js";
import { SyncLogSchema } from "./sync-log-schema.js";

vi.mock(import("#lib/server/deployment.js"), () => ({ isProductionDeployment: true }));
vi.mock(import("#lib/server/github-app-auth.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  installationTokens: { clear: () => {}, getToken: () => Promise.resolve("test-token") },
}));

// Local-only evidence: CI has no saves. Names & contents stay in pipeline/input and never in output.
const directory = path.resolve("pipeline/input", `v${trackerData.version}`, "save");
const files = existsSync(directory)
  ? readdirSync(directory).filter((name) => name.endsWith(".sav"))
  : [];

/** Every key anywhere in `value`, which for the tracker data includes each public game ID. */
const collectKeys = (value: unknown, keys = new Set<string>()): Set<string> => {
  if (!isSaveSection(value)) {
    return keys;
  }
  for (const [key, child] of Object.entries(value)) {
    keys.add(key);
    for (const entry of Array.isArray(child) ? child : [child]) {
      collectKeys(entry, keys);
    }
  }
  return keys;
};

const knownIds = collectKeys(trackerData);

/** Inspect strings & keys, exempting only complete tracker-known IDs, never arbitrary substrings. */
const leakedLabels = (value: unknown, privateValues: Record<string, unknown>): string[] => {
  const leaves: string[] = [];
  const visit = (child: unknown): void => {
    if (Array.isArray(child)) {
      for (const entry of child) {
        visit(entry);
      }
    } else if (isSaveSection(child)) {
      for (const [key, entry] of Object.entries(child)) {
        leaves.push(key);
        visit(entry);
      }
    } else if (typeof child === "string" || typeof child === "number") {
      leaves.push(String(child));
    }
  };
  visit(value);
  return Object.entries(privateValues).flatMap(([label, secret]) => {
    if ((typeof secret !== "string" && typeof secret !== "number") || String(secret).length === 0) {
      return [];
    }
    const text = String(secret);
    const escaped = text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
    const token = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "iu");
    return leaves.some((leaf) => {
      if (
        knownIds.has(leaf) ||
        (leaf.includes("/") && knownIds.has(leaf.slice(leaf.indexOf("/") + 1)))
      ) {
        return false;
      }
      return typeof secret === "number" ? leaf === text : token.test(leaf);
    })
      ? [label]
      : [];
  });
};

const stubFeedbackEnvironment = (): void => {
  vi.resetModules();
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("__sveltekit_cloudflare_platform", {
    env: {
      GITHUB_APP_ID: "test-app",
      GITHUB_APP_INSTALLATION_ID: "test-installation",
      GITHUB_APP_PRIVATE_KEY: "test-key",
      TURNSTILE_SECRET_KEY: "test-secret",
    },
  });
};

const openLocalSave = async (name: string) => {
  stubFeedbackEnvironment();
  const [
    { userState },
    { createSyncDiagnostics },
    { readSaveFile, stampOf },
    { POST: handlePost },
  ] = await Promise.all([
    import("#lib/stores/user-state.svelte.js"),
    import("#lib/sync/diagnostics.svelte.js"),
    import("#lib/sync/read-save.js"),
    import("../../routes/api/feedback/+server.js"),
  ]);
  const fullPath = path.join(directory, name);
  const file = new File([readFileSync(fullPath)], name, {
    lastModified: statSync(fullPath).mtimeMs,
  });
  const saved = await readSaveFile(file);
  const bundle = await unpackSavFile(file);
  userState.loadFromStorage();
  return { bundle, createSyncDiagnostics, handlePost, saved, stampOf, userState };
};

type OpenSave = Awaited<ReturnType<typeof openLocalSave>>;

const applyWithAnswers = ({ stampOf, userState }: OpenSave) => {
  const apply = async (
    save: ReadSave,
    answers: Record<string, SyncAnswer> = {},
    attempt = 0,
  ): Promise<SyncApplyOutcome> => {
    const outcome = await userState.applySyncedSave({
      ...stampOf(save),
      answers,
      day: save.day,
      extraction: save.extraction,
      metadata: save.metadata,
      wantsLane: () => true,
    });
    if (outcome.kind !== "ask") {
      return outcome;
    }
    if (attempt >= 5) {
      throw new Error("Save questions did not settle");
    }
    for (const question of outcome.questions) {
      answers[question.id] = question.kind === "farm" ? "new-farm" : "accept";
    }
    return apply(save, answers, attempt + 1);
  };
  return apply;
};

const snapshotFor = async (
  { createSyncDiagnostics, saved }: OpenSave,
  outcome: SyncApplyOutcome,
) => {
  const log = createSyncDiagnostics();
  await log.record(saved, outcome, {
    credentials: [],
    farmNames: [],
    farmNumbers: [],
    playerNames: [],
  });
  const syncLog = log.snapshot("build", "manual");
  return syncLog;
};

const privateValuesOf = (bundle: SaveBundle, saved: ReadSave) => {
  const pet = isSaveSection(bundle.gamedata?.pet) ? bundle.gamedata.pet : {};
  const mount = isSaveSection(bundle.player?.mount) ? bundle.player.mount : {};
  const facts = isSaveSection(bundle.gamedata?.t2_world_facts)
    ? bundle.gamedata.t2_world_facts
    : {};
  const daycare = Array.isArray(bundle.gamedata?.daycare) ? bundle.gamedata.daycare : [];
  const privateValues = {
    farmName: bundle.player?.farm_name,
    farmNumber: saved.metadata.identity.saveNumber,
    fileName: saved.fileName,
    hash: saved.hash,
    headerFarm: bundle.header?.farm_name,
    headerName: bundle.header?.name,
    lastPlayed: bundle.info?.last_played,
    modified: saved.modified,
    mountName: mount.name,
    petName: pet.name,
    playerName: bundle.player?.name,
    playtime: saved.playtime,
    worldName: facts.ari_name,
    ...Object.fromEntries(
      daycare.map((animal, index) => [
        `animalName${String(index)}`,
        isSaveSection(animal) ? animal.name : undefined,
      ]),
    ),
  };
  return privateValues;
};

const currentProgress = ({ userState }: OpenSave): Record<string, unknown> =>
  (JSON.parse(userState.exportBackup()) as { progress: Record<string, unknown> }).progress;

const summarizedProvenance = (attachment: ReturnType<typeof progressAttachment>): boolean =>
  isSaveSection(attachment.provenance) && attachment.provenance.summarized === true;

const byteLength = (value: string): number => new TextEncoder().encode(value).byteLength;

const feedbackService = (url: string): Promise<Response> => {
  if (url.includes("turnstile")) {
    return Promise.resolve(Response.json({ success: true }));
  }
  return Promise.resolve(
    Response.json({ html_url: "https://example.com/feedback/1", number: 1 }, { status: 201 }),
  );
};

const feedbackRequest = (
  attachment: ReturnType<typeof progressAttachment>,
  syncLog: Awaited<ReturnType<typeof snapshotFor>>,
) => {
  const url = new URL("https://mistria.fyi/api/feedback");
  const request = new Request(url.toString(), {
    body: JSON.stringify({
      appVersion: "build",
      gameDataVersion: trackerData.version,
      message: "m".repeat(5000),
      saveData: attachment,
      syncLog,
      turnstileToken: "test-token",
    }),
    headers: { "Content-Type": "application/json", Origin: url.origin },
    method: "POST",
  });
  // Happy DOM’s browser Request strips Origin; reconstruct the header the server receives.
  Object.defineProperty(request, "headers", {
    value: new Headers({
      "Content-Type": "application/json",
      Origin: url.origin,
    }),
  });
  return { request, url };
};

const postedFeedback = async (
  handlePost: OpenSave["handlePost"],
  attachment: ReturnType<typeof progressAttachment>,
  syncLog: Awaited<ReturnType<typeof snapshotFor>>,
) => {
  const fetchMock =
    vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(feedbackService);
  vi.stubGlobal("fetch", fetchMock);
  const { request, url } = feedbackRequest(attachment, syncLog);
  const response = await handlePost({ request, url } as Parameters<typeof handlePost>[0]);
  const call = fetchMock.mock.calls.find(([target]) => target.endsWith("/issues"));
  const init = requireFixture(call?.[1], "Feedback did not reach mocked GitHub");
  const { body } = JSON.parse(init.body as string) as { body: string };
  const jsonBlocks = [...body.matchAll(/```json\n(?<json>[\s\S]*?)\n```/gu)].map(
    (match) => JSON.parse(match[1]) as unknown,
  );
  return { body, jsonBlocks, response };
};

const saveWithUnknownItem = ({ bundle, saved }: OpenSave): ReadSave => {
  const mutated = mutableCopy(bundle);
  mutated.player = {
    ...mutated.player,
    items_acquired: [
      ...(Array.isArray(mutated.player?.items_acquired)
        ? (mutated.player.items_acquired as unknown[]).filter(
            (id): id is string => typeof id === "string",
          )
        : []),
      "unknown_feedback_probe",
    ],
  };
  const changed = {
    ...saved,
    extraction: extractSave(mutated),
    hash: "synthetic-changed-file",
  };
  return changed;
};

const localSaves = files.map((name, index) => ({ index: index + 1, name }));
const cleanUp = () => vi.unstubAllGlobals();

describe.skipIf(files.length === 0)(
  "real saves in public feedback (local assets only): applying saves & diagnostics",
  () => {
    afterEach(cleanUp);

    it.each(localSaves)(
      "applies local save $index without unknown IDs & records private-free diagnostics",
      async ({ name }) => {
        const save = await openLocalSave(name);
        const { bundle, saved } = save;
        const outcome = await applyWithAnswers(save)(saved);

        expect(outcome.kind).toBe("applied");
        expect(
          saved.extraction.diagnostics
            .filter((entry) => entry.code === "unknown-id")
            .map(() => "unknown-id"),
        ).toStrictEqual([]);

        const syncLog = await snapshotFor(save, outcome);

        expect(safeParse(SyncLogSchema, syncLog).success).toBe(true);
        expect(leakedLabels(syncLog, privateValuesOf(bundle, saved))).toStrictEqual([]);
      },
    );

    it.each(localSaves)(
      "excludes an unknown item from the attachment after updating save $index",
      async ({ name }) => {
        const save = await openLocalSave(name);
        const apply = applyWithAnswers(save);
        requireKind(await apply(save.saved), "applied");

        const changedOutcome = await apply(saveWithUnknownItem(save));

        expect(changedOutcome.kind).toBe("applied");

        const attachment = progressAttachment(currentProgress(save));

        expect(JSON.stringify(attachment)).not.toContain("unknown_feedback_probe");
      },
    );
  },
);

describe.skipIf(files.length === 0)(
  "real saves in public feedback (local assets only): attachments & submission",
  () => {
    afterEach(cleanUp);

    it.each(localSaves)(
      "summarizes local save $index within the byte limit without leaking private values",
      async ({ name }) => {
        const save = await openLocalSave(name);
        requireKind(await applyWithAnswers(save)(save.saved), "applied");
        const progress = currentProgress(save);
        const attachment = progressAttachment(progress);

        expect(leakedLabels(attachment, privateValuesOf(save.bundle, save.saved))).toStrictEqual(
          [],
        );
        expect(byteLength(JSON.stringify(attachment))).toBeLessThanOrEqual(
          MAX_PROGRESS_ATTACHMENT_BYTES,
        );
        expect(progressAttachment(attachment)).toStrictEqual(attachment);
        expect(summarizedProvenance(attachment)).toBe(
          byteLength(JSON.stringify(progress)) > 50 * 1024,
        );
      },
    );

    it.each(localSaves)(
      "submits bounded private-free attachments for local save $index",
      async ({ name }) => {
        const save = await openLocalSave(name);
        const outcome = requireKind(await applyWithAnswers(save)(save.saved), "applied");
        const syncLog = await snapshotFor(save, outcome);
        const attachment = progressAttachment(currentProgress(save));
        const { body, jsonBlocks, response } = await postedFeedback(
          save.handlePost,
          attachment,
          syncLog,
        );

        expect(response.status).toBe(200);
        expect(byteLength(body)).toBeLessThanOrEqual(65_536);
        expect(jsonBlocks).toHaveLength(2);
        expect(leakedLabels(jsonBlocks, privateValuesOf(save.bundle, save.saved))).toStrictEqual(
          [],
        );
      },
    );
  },
);
