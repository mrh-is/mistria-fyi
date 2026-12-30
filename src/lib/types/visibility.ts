import type { InferOutput } from "valibot";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import type { VisibilityLeafSchema } from "./tracker-data-schema/conditions.js";

type QuestVisibility = "available" | "completed" | "unavailable";

/** Only recursive edges are annotated; leaf payloads derive from the shared schema. */
type VisibilityCondition =
  | { readonly conditions: NonEmptyArray<VisibilityCondition>; readonly type: "and" }
  | { readonly conditions: NonEmptyArray<VisibilityCondition>; readonly type: "or" }
  | DeepReadonly<InferOutput<typeof VisibilityLeafSchema>>;

export type { QuestVisibility, VisibilityCondition };
