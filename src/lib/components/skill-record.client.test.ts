import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";

import SkillRecordHarness from "#lib/components/skill-record.test-harness.svelte";
import { perksOfSkill } from "#lib/engine/projections/skills.js";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { SkillId } from "#lib/types/tracker-data.js";

const skillId = "mining" as SkillId;

const expectMiningRecordRegistration = async () => {
  const feedbackContext = new FeedbackContext();
  const view = render(SkillRecordHarness, {
    feedbackContext,
    id: skillId,
    name: "Mining",
  });

  await waitFor(() => {
    expect(feedbackContext.registrations.size).toBe(1);
  });
  const [registration] = [...feedbackContext.registrations.values()];

  expect(registration).toMatchObject({
    category: "skill",
    displayName: "Mining",
    entityId: "mining",
  });
  expect(registration.extra).toHaveProperty("level");

  return { feedbackContext, view };
};

const renderCompactMining = () => {
  const view = render(SkillRecordHarness, {
    compact: true,
    feedbackContext: new FeedbackContext(),
    id: skillId,
    name: "Mining",
  });

  return view;
};

const expectMaxLevelStillNeedsPerks = async (view: ReturnType<typeof renderCompactMining>) => {
  userState.setSkillLevel(skillId, 60);
  await waitFor(() => {
    expect(view.getByRole("button", { name: "Increase Mining level" })).toBeDisabled();
  });
  // Level 60 alone leaves the skill incomplete while it has perks to buy.
  const record = view.container.querySelector("[data-skill-record]");

  expect(record).toHaveAttribute("data-complete", "false");
  expect(view.queryByTestId("skill-completion-mark")).toBeNull();

  return record;
};

const commitMiningLevel = async () => {
  const view = render(SkillRecordHarness, {
    feedbackContext: new FeedbackContext(),
    id: skillId,
    name: "Mining",
  });
  const editButton = () => view.getByRole("button", { name: /Edit Mining level, currently/u });

  await fireEvent.click(editButton());
  const input = view.getByRole("spinbutton", { name: "Mining level" });
  await fireEvent.input(input, { target: { value: "31" } });
  await fireEvent.keyDown(input, { key: "Enter" });
  return editButton;
};

const renderMiningAtLevelTwentyTwo = () => {
  userState.setSkillLevel(skillId, 22);

  const view = render(SkillRecordHarness, {
    feedbackContext: new FeedbackContext(),
    id: skillId,
    name: "Mining",
  });
  return view;
};

describe("<SkillRecord>", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("registers with skill metadata", async () => {
    const { feedbackContext, view } = await expectMiningRecordRegistration();

    expect(
      screen.getByRole("button", { name: "Edit Mining level, currently 0 of 60" }),
    ).toBeInTheDocument();

    await fireEvent.click(
      screen.getByRole("button", { name: "Edit Mining level, currently 0 of 60" }),
    );

    expect(screen.getByRole("spinbutton", { name: "Mining level" })).toHaveValue(0);

    view.unmount();

    expect(feedbackContext.registrations.size).toBe(0);
  });

  it("renders four decorative fifteen-level segments", () => {
    const view = renderMiningAtLevelTwentyTwo();

    const segments = view.container.querySelectorAll("[data-skill-segment]");

    expect(segments).toHaveLength(4);

    expect(view.getByTestId("skill-segments")).toHaveAttribute("aria-hidden", "true");

    expect(segments[0].querySelector("i")).toHaveStyle("width: 100%");

    expect(segments[1].querySelector("i")).toHaveStyle("width: 46.666666666666664%");

    expect(segments[2].querySelector("i")).toHaveStyle("width: 0%");
  });

  it("displays the mining level as a spaced & accessible count", () => {
    const view = renderMiningAtLevelTwentyTwo();

    expect(
      view.getByRole("button", { name: "Edit Mining level, currently 22 of 60" }),
    ).toHaveTextContent("Level 22 / 60");

    expect(view.getByRole("group", { name: "Mining level, 22 of 60" })).toBeInTheDocument();
  });

  it("commits a finite skill edit on Enter", async () => {
    const editButton = await commitMiningLevel();

    expect(editButton()).toHaveTextContent("Level 31 / 60");
  });

  it.each([
    {
      cancel: (input: HTMLElement) => fireEvent.blur(input),
      reason: "invalid",
      value: "not-a-number",
    },
    {
      cancel: (input: HTMLElement) => fireEvent.keyDown(input, { key: "Escape" }),
      reason: "escaped",
      value: "55",
    },
  ])("keeps the committed level after an $reason edit", async ({ cancel, value }) => {
    const editButton = await commitMiningLevel();
    await fireEvent.click(editButton());
    const input = screen.getByRole("spinbutton", { name: "Mining level" });
    await fireEvent.input(input, { target: { value } });
    await cancel(input);

    expect(editButton()).toHaveTextContent("Level 31 / 60");
  });

  it("offers the skill's perks below its level", () => {
    const view = render(SkillRecordHarness, {
      feedbackContext: new FeedbackContext(),
      id: skillId,
      name: "Mining",
    });

    const record = view.container.querySelector("[data-skill-record]");

    expect(record?.querySelector("[data-skill-perks]")).not.toBeNull();
    expect(view.getByRole("button", { name: /^Mining perks, \d+ locked$/u })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps controls bounded and marks completion without color alone", async () => {
    const view = renderCompactMining();

    expect(view.getByRole("button", { name: "Decrease Mining level" })).toBeDisabled();
    expect(view.container.querySelector("[data-skill-record]")).toHaveAttribute(
      "data-compact",
      "true",
    );

    const record = await expectMaxLevelStillNeedsPerks(view);

    for (const perkId of perksOfSkill(skillId)) {
      userState.togglePerk(perkId);
    }
    await waitFor(() => {
      expect(record).toHaveAttribute("data-complete", "true");
    });

    expect(view.getByTestId("skill-completion-mark")).toBeInTheDocument();
  });
});
