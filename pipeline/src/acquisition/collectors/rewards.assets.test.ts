import { describe, expect, it } from "vitest";

import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { Source } from "#lib/types/acquisition.js";
import type { ItemId } from "#lib/types/tracker-data.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { buildCutsceneQuestMap } from "../../extract/cutscene-quest-map.js";
import { evaluateExpressions } from "../../parse/evaluate.js";
import { parseFiddle } from "../../parse/parse-fiddle.js";
import { createRequirementContext } from "../../parse/requirements.js";
import { requireGameAssetsDir } from "../../test-helpers.js";
import { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectRewardSources } from "./rewards.js";

const isCelineBirthdayLetter = (source: Source): source is Extract<Source, { type: "letter" }> =>
  source.type === "letter" && source.letterId === "ari_birthday_celine_best_friend";
const templeFlowerSources = () => {
  const { data: fiddle } = parseFiddle(requireGameAssetsDir());
  evaluateExpressions(fiddle);
  const items = new SourceAccumulator("items");
  const cutsceneMap = buildCutsceneQuestMap(fiddle);
  collectRewardSources(
    fiddle,
    {
      accumulator: items,
      animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
      cosmeticAccumulator: new SourceAccumulator("cosmetics"),
      petCosmeticAccumulator: new SourceAccumulator("petCosmetics"),
      recipes: {
        diagnostics: new PipelineDiagnostics(),
        knownRecipeIds: new Set(),
        recipeIdByItemId: new Map(),
        sources: new SourceAccumulator("recipes"),
      },
    },
    createRequirementContext(
      fiddle.requirements as Record<string, unknown> | undefined,
      cutsceneMap,
    ),
  );
  const sources = items.get("seed_temple_flower" as ItemId);
  return sources;
};

describe("letter acquisition: real assets", () => {
  it("excludes day-based sources for Temple Flower Seeds", () => {
    const sources = templeFlowerSources();

    expect(sources.some((source) => source.type === "reach_day")).toBe(false);
  });

  it("preserves Celine’s birthday trigger & all three conditions", () => {
    const birthday = requireFixture(
      templeFlowerSources().find((entry): entry is Extract<Source, { type: "letter" }> =>
        isCelineBirthdayLetter(entry),
      ),
      "Expected birthday letter source",
    );

    expect({
      availability: birthday.availability?.type,
      trigger: birthday.trigger,
      type: birthday.type,
    }).toStrictEqual({ availability: "all", trigger: "birthday", type: "letter" });
    expect(JSON.stringify(birthday.availability)).toContain('"is_player_birthday"');
    expect(JSON.stringify(birthday.availability)).toContain('"heartLevel"');
    expect(JSON.stringify(birthday.availability)).toContain('"world_fact_is"');
  });
});
