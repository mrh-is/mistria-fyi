import type { VillagerId, VillagerRelationship } from "#lib/types/tracker-data.js";
import type { ChildChoice } from "#lib/types/user-progress.js";
import { recordEntries } from "#lib/utils/record.js";

/** The relationship facts a save merge treats as one unit: who the player is with, and kids. */
interface Household {
  breakUpsDisabled: boolean;
  childChoice: ChildChoice;
  villagerRelationships: Partial<Record<VillagerId, VillagerRelationship>>;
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

export { getPartnerId, getSpouseId, isRomantic, relationshipPresentation };
export type {
  Household,
  RelationshipActionValue,
  RelationshipPresentation,
  RelationshipPrompt,
  RelationshipStatus,
};
