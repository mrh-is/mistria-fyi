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
  partnerVillager: null | VillagerId;
  relationship: VillagerRelationship;
  villagerId: VillagerId;
}

const getSpouseId = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
): null | VillagerId => {
  for (const [villagerId, rel] of recordEntries(villagerRelationships)) {
    if (rel === "married") {
      return villagerId;
    }
  }
  return null;
};

/** A spouse takes precedence over an engagement left in inconsistent input. */
const getPartnerId = (
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>,
): null | VillagerId => {
  const spouse = getSpouseId(villagerRelationships);
  if (spouse !== null) {
    return spouse;
  }
  for (const [villagerId, relationship] of recordEntries(villagerRelationships)) {
    if (relationship === "proposed") {
      return villagerId;
    }
  }
  return null;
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
  const conflicts: MergeConflict[] = [];
  const breakUpsDisabled = incoming.breakUpsDisabled ?? local.breakUpsDisabled;
  const correctOldCascade =
    breakUpsDisabled &&
    !local.breakUpsDisabled &&
    getPartnerId(local.villagerRelationships) !== null;
  const counts = {
    breakUpsDisabled: Number(breakUpsDisabled !== local.breakUpsDisabled),
    childChoice: 0,
    villagerRelationships: 0,
  };
  const villagerRelationships = { ...local.villagerRelationships };
  let { childChoice } = local;

  const localMarried = getSpouseId(villagerRelationships);
  // The spouse whose household the incoming child choice may apply to, if that household is settled.
  let householdVillagerId: null | VillagerId = localMarried;

  if (incoming.villagerRelationships) {
    const importedRelationships = incoming.villagerRelationships;
    const importedMarried = getSpouseId(importedRelationships);
    // Spouses, past or present, that the general per-villager pass must not touch.
    const skipVillagerIds = new Set<VillagerId>();

    if (localMarried === null && importedMarried !== null) {
      villagerRelationships[importedMarried] = "married";
      counts.villagerRelationships++;
      householdVillagerId = importedMarried;
      skipVillagerIds.add(importedMarried);
      applyEngagementCascade(villagerRelationships, breakUpsDisabled);
    } else if (
      localMarried !== null &&
      importedMarried !== null &&
      importedMarried !== localMarried
    ) {
      conflicts.push({
        incomingVillagerId: importedMarried,
        kind: "spouse",
        localVillagerId: localMarried,
      });
      skipVillagerIds.add(localMarried);
      skipVillagerIds.add(importedMarried);
      householdVillagerId = null;
    } else if (localMarried !== null) {
      const importedLocalSpouseRel = importedRelationships[localMarried];
      if (importedLocalSpouseRel && importedLocalSpouseRel !== "married") {
        conflicts.push({
          incomingRelationship: importedLocalSpouseRel,
          kind: "relationship",
          localRelationship: "married",
          villagerId: localMarried,
        });
        householdVillagerId = null;
      }
      skipVillagerIds.add(localMarried);
    }

    const mergeRelationship = (villagerId: VillagerId, importedRel: VillagerRelationship): void => {
      if (importedRel === "undecided" || skipVillagerIds.has(villagerId)) {
        return;
      }

      const localRel = villagerRelationships[villagerId] ?? "undecided";
      if (localRel === importedRel) {
        return;
      }

      const movesForward =
        localRel === "undecided" ||
        (correctOldCascade && localRel === "platonic" && importedRel === "romantic") ||
        (relationshipBranch(localRel) === relationshipBranch(importedRel) &&
          relationshipRank(importedRel) > relationshipRank(localRel));
      if (movesForward) {
        villagerRelationships[villagerId] = importedRel;
        counts.villagerRelationships++;
      } else {
        conflicts.push({
          incomingRelationship: importedRel,
          kind: "relationship",
          localRelationship: localRel,
          villagerId,
        });
      }
    };
    for (const [villagerId, importedRel] of recordEntries(importedRelationships)) {
      mergeRelationship(villagerId, importedRel);
    }
  }

  const importedChoice = incoming.childChoice;
  if (
    householdVillagerId !== null &&
    importedChoice !== undefined &&
    importedChoice !== "undeclared"
  ) {
    if (childChoice === "undeclared") {
      childChoice = importedChoice;
      counts.childChoice = 1;
    } else if (childChoice !== importedChoice) {
      conflicts.push({
        incomingChildChoice: importedChoice,
        kind: "childChoice",
        localChildChoice: childChoice,
        villagerId: householdVillagerId,
      });
    }
  }

  applyEngagementCascade(villagerRelationships, breakUpsDisabled);
  return { breakUpsDisabled, childChoice, conflicts, counts, villagerRelationships };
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
  if (partnerVillager === null) {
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
  const hasOtherPartner = partnerVillager !== null && partnerVillager !== villagerId;

  if (relationship === "undecided") {
    if (level < CHOOSE_PATH_HEARTS) {
      return { actions: [] };
    }
    return {
      actions: hasOtherPartner && !breakUpsDisabled ? ["platonic"] : ["platonic", "romantic"],
      prompt: "choose_path",
      status: "path_not_chosen",
    };
  }

  if (relationship === "platonic") {
    return { actions: [], status: "best_friends" };
  }

  if (relationship === "romantic") {
    return {
      actions: level >= PROPOSAL_HEARTS && !hasOtherPartner ? ["proposed"] : [],
      prompt: level >= PROPOSAL_HEARTS && !hasOtherPartner ? "next_note" : undefined,
      showsProposalWarning: level >= PROPOSAL_HEARTS && !hasOtherPartner && !breakUpsDisabled,
      status: "dating",
    };
  }

  if (relationship === "proposed") {
    return {
      actions: ["married"],
      prompt: "next_note",
      status: "engaged",
    };
  }

  if (childChoice === "undeclared") {
    return {
      actions: ["yes", "no"],
      prompt: "household",
      status: "married",
    };
  }

  return {
    actions: [],
    status: childChoice === "yes" ? "married_kids" : "married_child_free",
  };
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
