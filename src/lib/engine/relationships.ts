import type { VillagerId, VillagerRelationship } from "#lib/types/tracker-data.js";
import type { ChildChoice, MergeConflict } from "#lib/types/user-progress.js";
import { recordEntries } from "#lib/utils/record.js";

/** The relationship facts a save merge treats as one unit: who the player is with, and kids. */
interface Household {
  breakUpsDisabled: boolean;
  childChoice: ChildChoice;
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>;
}

/** The merged household, with what changed and what was skipped as a conflict. */
interface HouseholdMergeResult extends Household {
  conflicts: MergeConflict[];
  counts: { breakUpsDisabled: number; childChoice: number; villagerRelationships: number };
}

type RelationshipActionValue = "married" | "no" | "platonic" | "proposed" | "romantic" | "yes";

interface RelationshipPresentation {
  actions: RelationshipActionValue[];
  prompt?: RelationshipPrompt;
  showsProposalWarning?: boolean;
  status?: RelationshipStatus;
}

type RelationshipPrompt = "choose_path" | "household" | "next_note";

type RelationshipStatus =
  | "best_friends"
  | "dating"
  | "engaged"
  | "married_child_free"
  | "married_kids"
  | "married"
  | "path_not_chosen";

interface RelationshipPresentationInput {
  breakUpsDisabled: boolean;
  childChoice: ChildChoice;
  level: number;
  partnerVillager: undefined | VillagerId;
  relationship: VillagerRelationship;
  villagerId: VillagerId;
}

const getSpouseId = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
): undefined | VillagerId => {
  for (const [villagerId, rel] of recordEntries(villagerRelationships)) {
    if (rel === "married") {
      return villagerId;
    }
  }
  return undefined;
};

/** A spouse takes precedence over an engagement left in inconsistent input. */
const getPartnerId = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
): undefined | VillagerId => {
  const spouse = getSpouseId(villagerRelationships);
  if (spouse !== undefined) {
    return spouse;
  }
  for (const [villagerId, relationship] of recordEntries(villagerRelationships)) {
    if (relationship === "proposed") {
      return villagerId;
    }
  }
  return undefined;
};

const isRomantic = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
  villagerId: VillagerId,
): boolean => {
  const rel = villagerRelationships[villagerId];
  return rel === "romantic" || rel === "proposed" || rel === "married";
};

/**
 * Merges an imported household into the local one without mutating either. The policy:
 *
 * - No local spouse: an incoming marriage applies silently. With break-ups enabled, other
 *   romances become platonic; undecided paths stay open.
 * - Different spouses: one spouse conflict; the incoming marriage and child choice are skipped,
 *   while other villagers still merge.
 * - Same spouse: an incoming non-married value for the local spouse is a conflict, and disputes
 *   the household its child choice would apply to.
 * - Everyone else: a forward move within a branch (undecided → anything, romantic → proposed) is
 *   silent; a move between branches or backward is a conflict. An incoming "undecided" or an
 *   omitted villager is a no-op.
 * - Child choice applies only against a settled household, and conflicts when both sides declared
 *   different choices.
 */
const mergeHousehold = (
  local: Readonly<Household>,
  incoming: Partial<Household>,
): HouseholdMergeResult => {
  const merge = startHouseholdMerge(local, incoming);
  const householdVillagerId = mergeRelationships(merge, incoming.villagerRelationships);
  const childChoice = mergeChildChoice(merge, incoming.childChoice, householdVillagerId);
  const { breakUpsDisabled, conflicts, counts, villagerRelationships } = merge;
  applyEngagementCascade(villagerRelationships, breakUpsDisabled);
  return { breakUpsDisabled, childChoice, conflicts, counts, villagerRelationships };
};

const startHouseholdMerge = (local: Readonly<Household>, incoming: Partial<Household>) => {
  const conflicts: MergeConflict[] = [];
  const breakUpsDisabled = incoming.breakUpsDisabled ?? local.breakUpsDisabled;
  const correctOldCascade =
    breakUpsDisabled &&
    !local.breakUpsDisabled &&
    getPartnerId(local.villagerRelationships) !== undefined;
  const counts = {
    breakUpsDisabled: Number(breakUpsDisabled !== local.breakUpsDisabled),
    childChoice: 0,
    villagerRelationships: 0,
  };
  const villagerRelationships = { ...local.villagerRelationships };
  return {
    breakUpsDisabled,
    childChoice: local.childChoice,
    conflicts,
    correctOldCascade,
    counts,
    villagerRelationships,
  };
};

type HouseholdMerge = ReturnType<typeof startHouseholdMerge>;

const mergeRelationships = (
  merge: HouseholdMerge,
  importedRelationships: Household["villagerRelationships"] | undefined,
): undefined | VillagerId => {
  const localMarried = getSpouseId(merge.villagerRelationships);
  if (!importedRelationships) {
    return localMarried;
  }
  const importedMarried = getSpouseId(importedRelationships);
  const householdVillagerId = mergeSpouse(
    merge,
    { importedMarried, localMarried },
    importedRelationships,
  );
  // Spouses, past or present, that the general per-villager pass must not touch.
  for (const [villagerId, importedRel] of recordEntries(importedRelationships)) {
    if (villagerId !== localMarried && villagerId !== importedMarried) {
      mergeRelationship(merge, villagerId, importedRel);
    }
  }
  return householdVillagerId;
};

// The spouse whose household the incoming child choice may apply to, if that household is settled.
const mergeSpouse = (
  merge: HouseholdMerge,
  {
    importedMarried,
    localMarried,
  }: { importedMarried: undefined | VillagerId; localMarried: undefined | VillagerId },
  importedRelationships: Household["villagerRelationships"],
): undefined | VillagerId => {
  if (localMarried === undefined && importedMarried !== undefined) {
    addImportedSpouse(merge, importedMarried);
    return importedMarried;
  }
  if (localMarried === undefined) {
    return undefined;
  }
  return settleLocalSpouse(
    merge.conflicts,
    { importedMarried, localMarried },
    importedRelationships,
  );
};

const addImportedSpouse = (
  { breakUpsDisabled, counts, villagerRelationships }: HouseholdMerge,
  spouse: VillagerId,
): void => {
  villagerRelationships[spouse] = "married";
  counts.villagerRelationships++;
  applyEngagementCascade(villagerRelationships, breakUpsDisabled);
};

const settleLocalSpouse = (
  conflicts: MergeConflict[],
  {
    importedMarried,
    localMarried,
  }: { importedMarried: undefined | VillagerId; localMarried: VillagerId },
  importedRelationships: Household["villagerRelationships"],
): undefined | VillagerId => {
  if (importedMarried !== undefined && importedMarried !== localMarried) {
    conflicts.push({
      incomingVillagerId: importedMarried,
      kind: "spouse",
      localVillagerId: localMarried,
    });
    return undefined;
  }
  const importedLocalSpouseRel = importedRelationships[localMarried];
  if (importedLocalSpouseRel && importedLocalSpouseRel !== "married") {
    conflicts.push({
      incomingRelationship: importedLocalSpouseRel,
      kind: "relationship",
      localRelationship: "married",
      villagerId: localMarried,
    });
    return undefined;
  }
  return localMarried;
};

const mergeRelationship = (
  merge: HouseholdMerge,
  villagerId: VillagerId,
  importedRel: VillagerRelationship,
): void => {
  if (importedRel === "undecided") {
    return;
  }
  const localRel = merge.villagerRelationships[villagerId] ?? "undecided";
  if (localRel === importedRel) {
    return;
  }
  if (relationshipMovesForward(localRel, importedRel, merge.correctOldCascade)) {
    merge.villagerRelationships[villagerId] = importedRel;
    merge.counts.villagerRelationships++;
  } else {
    merge.conflicts.push({
      incomingRelationship: importedRel,
      kind: "relationship",
      localRelationship: localRel,
      villagerId,
    });
  }
};

const relationshipMovesForward = (
  localRel: VillagerRelationship,
  importedRel: VillagerRelationship,
  correctOldCascade: boolean,
): boolean =>
  localRel === "undecided" ||
  (correctOldCascade && localRel === "platonic" && importedRel === "romantic") ||
  (relationshipBranch(localRel) === relationshipBranch(importedRel) &&
    relationshipRank(importedRel) > relationshipRank(localRel));

const mergeChildChoice = (
  { childChoice, conflicts, counts }: HouseholdMerge,
  importedChoice: Household["childChoice"] | undefined,
  householdVillagerId: undefined | VillagerId,
): Household["childChoice"] => {
  if (
    householdVillagerId === undefined ||
    importedChoice === undefined ||
    importedChoice === "undeclared"
  ) {
    return childChoice;
  }
  if (childChoice === "undeclared") {
    counts.childChoice = 1;
    return importedChoice;
  }
  if (childChoice !== importedChoice) {
    conflicts.push({
      incomingChildChoice: importedChoice,
      kind: "childChoice",
      localChildChoice: childChoice,
      villagerId: householdVillagerId,
    });
  }
  return childChoice;
};

/** Ends existing romances when a partner exists and break-ups are enabled. Mutates in place. */
const applyEngagementCascade = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
  breakUpsDisabled: boolean,
): void => {
  if (breakUpsDisabled) {
    return;
  }
  const partnerVillager = getPartnerId(villagerRelationships);
  if (partnerVillager === undefined) {
    return;
  }
  for (const [villagerId, rel] of recordEntries(villagerRelationships)) {
    if (villagerId !== partnerVillager && (rel === "romantic" || rel === "proposed")) {
      villagerRelationships[villagerId] = "platonic";
    }
  }
};

/**
 * Which branch of the relationship tree `rel` belongs to: `undecided` splits into a `platonic`
 * branch and a `romantic` branch (romantic → proposed → married). Used to tell a lateral move
 * (a household merge conflict) from a forward move up a branch (silent).
 */
const relationshipBranch = (rel: VillagerRelationship): "platonic" | "romantic" | "undecided" => {
  if (rel === "platonic") {
    return "platonic";
  }
  if (rel === "undecided") {
    return "undecided";
  }
  return "romantic";
};

/** The hearts at which a dateable villager offers the choice between friendship & romance. */
const CHOOSE_PATH_HEARTS = 8;
/** The hearts at which the player can propose. */
const PROPOSAL_HEARTS = 10;

const relationshipPresentation = ({
  breakUpsDisabled,
  childChoice,
  level,
  partnerVillager,
  relationship,
  villagerId,
}: RelationshipPresentationInput): RelationshipPresentation => {
  const hasOtherPartner = partnerVillager !== undefined && partnerVillager !== villagerId;

  return relationshipPresentations[relationship]({
    breakUpsDisabled,
    childChoice,
    hasOtherPartner,
    level,
  });
};

interface PresentationContext {
  breakUpsDisabled: boolean;
  childChoice: Household["childChoice"];
  hasOtherPartner: boolean;
  level: number;
}

const relationshipPresentations: Record<
  VillagerRelationship,
  (context: PresentationContext) => RelationshipPresentation
> = {
  married: ({ childChoice }) =>
    childChoice === "undeclared"
      ? { actions: ["yes", "no"], prompt: "household", status: "married" }
      : { actions: [], status: childChoice === "yes" ? "married_kids" : "married_child_free" },
  platonic: () => ({ actions: [], status: "best_friends" }),
  proposed: () => ({ actions: ["married"], prompt: "next_note", status: "engaged" }),
  romantic: ({ breakUpsDisabled, hasOtherPartner, level }) => {
    const canPropose = level >= PROPOSAL_HEARTS && !hasOtherPartner;
    return {
      actions: canPropose ? ["proposed"] : [],
      prompt: canPropose ? "next_note" : undefined,
      showsProposalWarning: canPropose && !breakUpsDisabled,
      status: "dating",
    };
  },
  undecided: ({ breakUpsDisabled, hasOtherPartner, level }) =>
    level < CHOOSE_PATH_HEARTS
      ? { actions: [] }
      : {
          actions: hasOtherPartner && !breakUpsDisabled ? ["platonic"] : ["platonic", "romantic"],
          prompt: "choose_path",
          status: "path_not_chosen",
        },
};

const RELATIONSHIP_RANKS: Readonly<Record<VillagerRelationship, number>> = {
  married: 3,
  platonic: 1,
  proposed: 2,
  romantic: 1,
  undecided: 0,
};

/** Progress within a relationship branch; only meaningful when comparing two values on the same branch. */
const relationshipRank = (rel: VillagerRelationship): number => RELATIONSHIP_RANKS[rel];

export {
  applyEngagementCascade,
  getPartnerId,
  getSpouseId,
  isRomantic,
  mergeHousehold,
  relationshipBranch,
  relationshipPresentation,
  relationshipRank,
};
export type {
  Household,
  HouseholdMergeResult,
  RelationshipActionValue,
  RelationshipPresentation,
  RelationshipPrompt,
  RelationshipStatus,
};
