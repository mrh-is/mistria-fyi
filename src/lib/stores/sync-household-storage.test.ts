import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { extractSave } from "#lib/engine/import-save.js";
import { progressFacts } from "#lib/engine/provenance.js";
import { applySyncBundle } from "#lib/engine/sync-apply.js";
import type { SyncAnswers, SyncState } from "#lib/engine/sync-apply/contract.js";
import { readProgressBlob } from "#lib/stores/progress-storage.js";
import type { AdoptedProgress } from "#lib/stores/progress-storage/loaded-progress.js";
import type { StoredDocument } from "#lib/stores/progress-storage/migrations.js";
import { serializeProgress } from "#lib/stores/progress-storage/serialize.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import { mutableCopy } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

const FIXTURES = import.meta.glob<StoredDocument>("./progress-storage-fixtures/v*.json", {
  eager: true,
  import: "default",
});
const FARM = { creationVersion: null, saveNumber: "123" };

const read = (json: string): AdoptedProgress => {
  const result = readProgressBlob(json, "strict");
  if (result.kind !== "ok") {
    throw new Error(`Unreadable compatibility fixture: ${result.kind}`);
  }
  return result.loaded;
};

const marriedSave = () =>
  extractSave({
    gamedata: {
      t2_world_facts: {
        ...Object.fromEntries(
          recordEntries(trackerData.villagers)
            .filter(([, villager]) => villager.dateable)
            .map(([id]) => [`${id}_status`, null]),
        ),
        adeline_status: "spouse",
      },
    },
    player: {
      children: [],
      disable_break_ups: true,
      pending_child: { due_date: 1000, utero: "ari" },
    },
  });

const incomingMarriage = () => ({ extraction: mutableCopy(marriedSave()), farm: FARM });

const acceptQuestions = (state: SyncState, incoming: ReturnType<typeof incomingMarriage>) => {
  const answers: Record<string, "accept"> = {};
  const first = applySyncBundle(state, incoming, { fresh: state });
  if (first.kind === "ask") {
    for (const householdQuestion of first.questions) {
      answers[householdQuestion.id] = "accept";
    }
  }
  return answers;
};

const restoreAcceptedMarriage = (fixture: StoredDocument) => {
  const loaded = read(JSON.stringify(fixture));
  const state: SyncState = { farm: FARM, history: loaded.history, progress: loaded.progress };
  const incoming = incomingMarriage();
  const answers = acceptQuestions(state, incoming);
  const accepted = applySyncBundle(state, incoming, { answers, fresh: state });

  expect(accepted.kind).toBe("applied");

  const { result } = requireKind(accepted, "applied");
  const json = serializeProgress({ ...loaded, ...result.state });
  return { applied: result.state, incoming, json, loaded, restored: read(json), state };
};

const keepManualEdit = ({
  incoming,
  restored,
  state,
}: Pick<ReturnType<typeof restoreAcceptedMarriage>, "incoming" | "restored" | "state">) => {
  restored.history.provenance.breakUpsDisabled = { source: "manual" };
  const edited: SyncState = {
    farm: FARM,
    history: restored.history,
    progress: restored.progress,
  };
  incoming.extraction.fields.breakUpsDisabled.value = false;
  const question = applySyncBundle(edited, incoming, { fresh: state });

  expect(question.kind).toBe("ask");

  const householdPrompt = requireKind(question, "ask");
  const keep: SyncAnswers = Object.fromEntries(
    householdPrompt.questions.map(({ id }) => [id, "keep"]),
  );
  const kept = applySyncBundle(edited, incoming, { answers: keep, fresh: state });
  const keptResult = requireKind(kept, "applied");
  return read(serializeProgress({ ...restored, ...keptResult.result.state }));
};

describe.each(recordEntries(FIXTURES))("household sync compatibility: %s", (_name, fixture) => {
  it("round-trips applied facts without changing the storage version", () => {
    const { applied, json, restored } = restoreAcceptedMarriage(fixture);

    expect((JSON.parse(json) as { version: number }).version).toBe(CURRENT_SERIALIZATION_VERSION);
    expect(progressFacts(restored.progress)).toStrictEqual(progressFacts(applied.progress));
    expect(restored.progress.childChoice).toBe("yes");
    expect(restored.progress.breakUpsDisabled).toBe(true);
  });

  it("round-trips history & retained values", () => {
    const { applied, loaded, restored } = restoreAcceptedMarriage(fixture);

    expect(restored.history).toStrictEqual(applied.history);
    expect(restored.retained).toStrictEqual(loaded.retained);
  });

  it("keeps an unordered manual edit after restore & a fresh apply", () => {
    const { incoming, restored, state } = restoreAcceptedMarriage(fixture);
    const reloaded = keepManualEdit({ incoming, restored, state });
    const repeated = applySyncBundle(
      { farm: FARM, history: reloaded.history, progress: reloaded.progress },
      incoming,
      { fresh: state },
    );

    expect(repeated.kind).toBe("applied");
    expect(reloaded.progress.breakUpsDisabled).toBe(true);
    expect(reloaded.history.resolutions.breakUpsDisabled).toStrictEqual({ saveValue: null });
  });
});
