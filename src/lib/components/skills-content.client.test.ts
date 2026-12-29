import { screen } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { beforeEach, describe, expect, it } from "vitest";

import SkillsContent from "#lib/components/skills-content.svelte";
import { MAX_SKILL_LEVEL } from "#lib/engine/progress.js";
import { perksOfSkill } from "#lib/engine/projections/skills.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { SkillId } from "#lib/types/tracker-data.js";

const skillId = "mining" as SkillId;

const miningRecord = () => screen.queryByRole("button", { name: /^Edit Mining level/u });

const completeMiningExceptLastPerk = () => {
  renderWithFeedback(SkillsContent, { locale: "en" });
  const [lastPerk, ...otherPerks] = perksOfSkill(skillId).toReversed();

  userState.setSkillLevel(skillId, MAX_SKILL_LEVEL);
  for (const perkId of otherPerks) {
    userState.togglePerk(perkId);
  }
  flushSync();
  return lastPerk;
};

describe("<SkillsContent>", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("keeps a maxed skill visible until every perk is bought", () => {
    const lastPerk = completeMiningExceptLastPerk();

    expect(miningRecord()).not.toBeNull();

    // A finished skill moves into the closed Completed fold.
    userState.togglePerk(lastPerk);
    flushSync();

    expect(miningRecord()).toBeNull();
    expect(screen.getByRole("button", { expanded: false, name: "Completed" })).toBeInTheDocument();
  });
});
