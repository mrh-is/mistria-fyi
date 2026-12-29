import { trackerData } from "#lib/data/index.js";
import { getSpouseId } from "#lib/engine/relationships.js";
import type { VillagerId, VillagerRelationship } from "#lib/types/tracker-data.js";
import type { ChildChoice, QuestState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import type { SaveSection } from "../save-bundle.js";
import { isSaveSection } from "../save-bundle.js";
import type { Collector } from "./collector.js";
import type { SectionReader } from "./section-reader.js";
import { readScalar } from "./section-reader.js";

/** Each `{villager}_is_{suffix}` status flag & its relationship, the spouse first. */
const RELATIONSHIP_FACTS: readonly (readonly [string, VillagerRelationship])[] = [
  ["spouse", "married"],
  ["fiance", "proposed"],
  ["dating", "romantic"],
  ["best_friend", "platonic"],
];

type SavedRelationships = Readonly<Partial<Record<VillagerId, VillagerRelationship>>>;

const readVillagerRelationship = (
  villagerId: VillagerId,
  facts: SaveSection,
  collector: Collector,
) => {
  const key = `${villagerId}_status`;
  const raw = facts[key];
  const explicit = RELATIONSHIP_FACTS.find(([suffix]) => suffix === raw);
  if (raw === null || explicit) {
    return explicit?.[1];
  }
  collector.report(
    {
      code: raw === undefined ? "absent" : "invalid-value",
      path: `gamedata.t2_world_facts.${key}`,
    },
    ["villagerRelationships"],
  );
  const status = RELATIONSHIP_FACTS.find(([suffix]) => {
    const val = facts[`${villagerId}_is_${suffix}`];
    return val === true || val === 1;
  });
  return status?.[1];
};

const creditPregnancySpouse = (
  pregnancyVillagerId: undefined | VillagerId,
  {
    facts,
    relationships,
  }: Readonly<{ facts: SaveSection | undefined; relationships: Mutable<SavedRelationships> }>,
  collector: Collector,
) => {
  if (pregnancyVillagerId === undefined) {
    return;
  }
  const key = `${pregnancyVillagerId}_status`;
  const raw = facts?.[key];
  const explicit = raw === null || RELATIONSHIP_FACTS.some(([suffix]) => suffix === raw);
  if (explicit && raw !== "spouse") {
    collector.report({ code: "invalid-value", path: `gamedata.t2_world_facts.${key}` }, [
      "villagerRelationships",
    ]);
  } else if (!explicit && getSpouseId(relationships) === undefined) {
    relationships[pregnancyVillagerId] = "married";
  }
};

const readRelationships = (
  facts: SaveSection | undefined,
  pregnancyVillagerId: undefined | VillagerId,
  collector: Collector,
) => {
  if (!facts && pregnancyVillagerId === undefined) {
    return;
  }
  const relationships: Mutable<SavedRelationships> = {};
  if (facts) {
    readDateableRelationships(facts, relationships, collector);
  }
  creditPregnancySpouse(pregnancyVillagerId, { facts, relationships }, collector);
  return relationships;
};

const readDateableRelationships = (
  facts: SaveSection,
  relationships: Mutable<SavedRelationships>,
  collector: Collector,
): void => {
  for (const [villagerId, villager] of recordEntries(trackerData.villagers)) {
    if (villager.dateable === true) {
      const relationship = readVillagerRelationship(villagerId, facts, collector);
      if (relationship !== undefined) {
        relationships[villagerId] = relationship;
      }
    }
  }
};

const reportChildFacts = (
  player: SectionReader,
  validity: Readonly<{ children: boolean; hasPregnancyEvidence: boolean; pending: boolean }>,
  collector: Collector,
) => {
  for (const [key, valid] of [
    ["pending_child", validity.pending],
    ["children", validity.children],
  ] as const) {
    if (!valid && !validity.hasPregnancyEvidence) {
      collector.report(
        {
          code: player.value(key) === undefined ? "absent" : "invalid-value",
          path: `player.${key}`,
        },
        ["childChoice"],
      );
    }
  }
};

const readChildChoice = (
  player: SectionReader,
  {
    hasPlayerSection,
    hasPregnancyEvidence,
  }: Readonly<{ hasPlayerSection: boolean; hasPregnancyEvidence: boolean }>,
  collector: Collector,
): ChildChoice | undefined => {
  // Only wanting children leaves evidence; a household that chose none reads as undeclared.
  if (!hasPlayerSection && !hasPregnancyEvidence) {
    return undefined;
  }
  const children = player.value("children");
  const pending = player.value("pending_child");
  const validPending = isPendingChildReadable(pending);
  const hasChild =
    validPending ||
    (Array.isArray(children) &&
      children.some((child: unknown) => isSaveSection(child) && typeof child.name === "string"));
  const childChoice = childChoiceFromEvidence(hasChild || hasPregnancyEvidence, pending, children);
  const pendingReadable = pending === null || validPending;
  reportChildFacts(
    player,
    { children: areChildrenReadable(children), hasPregnancyEvidence, pending: pendingReadable },
    collector,
  );
  return childChoice;
};

const isPendingChildReadable = (pending: unknown): boolean =>
  isSaveSection(pending) &&
  typeof pending.due_date === "number" &&
  Number.isFinite(pending.due_date) &&
  pending.due_date >= 0 &&
  (pending.utero === "ari" || pending.utero === "spouse" || pending.utero === "stork");

const childChoiceFromEvidence = (
  hasChild: boolean,
  pending: unknown,
  children: unknown,
): ChildChoice | undefined => {
  if (hasChild) {
    return "yes";
  }
  return pending === null && Array.isArray(children) && children.length === 0
    ? "undeclared"
    : undefined;
};

const areChildrenReadable = (children: unknown): boolean =>
  Array.isArray(children) &&
  children.every((child: unknown) => isSaveSection(child) && typeof child.name === "string");

const readHousehold = (
  player: SectionReader,
  {
    facts,
    foundQuests,
    hasPlayerSection,
  }: Readonly<{
    facts: SaveSection | undefined;
    foundQuests: Readonly<Record<string, QuestState>>;
    hasPlayerSection: boolean;
  }>,
  collector: Collector,
) => {
  // ── Villager relationships (from gamedata.json → t2_world_facts → {villager}_status) ──
  // Explicit statuses include null for undecided. Legacy flags still add partial evidence, with
  // a spouse beating dating. A pregnancy quest can name the spouse only without an explicit status.
  const pregnancyVillagerId = recordEntries(trackerData.pregnancyQuestByVillager).find(
    ([, questId]) => Object.hasOwn(foundQuests, questId),
  )?.[0];
  const villagerRelationships = readRelationships(facts, pregnancyVillagerId, collector);
  const breakUpsDisabled = readScalar(
    player.value("disable_break_ups"),
    {
      field: "breakUpsDisabled",
      isValid: (value): value is boolean => typeof value === "boolean",
      path: "player.disable_break_ups",
    },
    collector,
  );
  // ── Child choice (children, a pending child or stork visit, or a pregnancy quest) ──
  const pendingStorkVisit = facts?.pending_stork_visit === 1 || facts?.pending_stork_visit === true;
  const childChoice = readChildChoice(
    player,
    {
      hasPlayerSection,
      hasPregnancyEvidence: pregnancyVillagerId !== undefined || pendingStorkVisit,
    },
    collector,
  );
  return { breakUpsDisabled, childChoice, villagerRelationships };
};

export { readHousehold };
