import type { InferOutput } from "valibot";

import type { NonEmptyArray } from "#lib/utils/record.js";

import type { VisibilityLeafSchema } from "./tracker-data-schema/conditions.js";

type QuestVisibility = "available" | "completed" | "unavailable";

/** Only recursive edges are annotated; leaf payloads derive from the shared schema. */
type VisibilityCondition =
  | { conditions: NonEmptyArray<VisibilityCondition>; type: "and" }
  | { conditions: NonEmptyArray<VisibilityCondition>; type: "or" }
  | InferOutput<typeof VisibilityLeafSchema>;

export type { QuestVisibility, VisibilityCondition };
