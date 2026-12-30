<script lang="ts">
  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
  } from "#lib/components/ui/alert-dialog/index.js";
  import { buttonVariants } from "#lib/components/ui/button/button.svelte";
  import type { GuardSubject } from "#lib/controllers/spoiler-guard.svelte.js";
  import { trackerData } from "#lib/data/index.js";
  import { canPlanConditionMutations } from "#lib/engine/visibility/can-plan-condition.js";
  import type { VisibilityCondition } from "#lib/types/visibility.js";

  let {
    condition,
    onCancel,
    onComplete,
    onCompleteAndUpdate,
    open = $bindable(false),
    revealSection = false,
    subject,
  }: {
    condition?: VisibilityCondition;
    onCancel: () => void;
    onComplete: () => void;
    onCompleteAndUpdate: () => void;
    open?: boolean;
    revealSection?: boolean;
    /** What the dialog asks about; absent for an item whose name is still covered. */
    subject?: GuardSubject;
  } = $props();

  const invertible = $derived(
    !revealSection && condition !== undefined && canPlanConditionMutations(condition, trackerData),
  );
  // Checking off an item whose name is still covered gets the playful wording; anything the player
  // can see gets the plain question. Without the update button, "just this" has nothing to
  // contrast with.
  const copy = $derived.by(() => {
    if (revealSection) {
      return {
        complete: "Reveal section",
        completeAndUpdate: "",
        description: "This section contains things you haven’t reached yet.",
        title: "Reveal this section?",
      };
    }
    if (subject === undefined) {
      return {
        complete: invertible ? "YOLO (just this one thing)" : /* @wc-include */ "YOLO",
        completeAndUpdate: "YOLO, and prerequisites",
        description: "You haven’t even revealed its name!",
        title: "Check off this item?",
      };
    }
    const plain = {
      complete: invertible ? "Yes, just this one" : "Yes",
      completeAndUpdate: "Yes, and prerequisites too",
    };
    return "floor" in subject
      ? {
          ...plain,
          description:
            "Based on your tracked progress, you haven’t broken the seal on the way there yet. Are you sure?",
          title: `Head down to floor ${subject.floor}?`,
        }
      : {
          ...plain,
          description:
            "Based on your tracked progress, it doesn’t seem like you should be able to get this yet. Are you sure?",
          title: `Check off ${subject.name}?`,
        };
  });
</script>

<AlertDialog bind:open>
  <AlertDialogContent>
    <AlertDialogHeader>
      <AlertDialogTitle>{copy.title}</AlertDialogTitle>
      <AlertDialogDescription>
        {copy.description}
      </AlertDialogDescription>
    </AlertDialogHeader>
    <!-- The longer confirmations wrap inside a phone-width dialog instead of overflowing it. -->
    <AlertDialogFooter
      class="flex-wrap [&>button]:h-auto [&>button]:min-h-11 [&>button]:py-2 [&>button]:text-balance [&>button]:whitespace-normal"
    >
      <AlertDialogCancel onclick={onCancel}>
        <!-- @wc-context: spoiler dialog cancel -->Never mind
      </AlertDialogCancel>
      <AlertDialogAction
        class={`${buttonVariants({ variant: invertible ? "outline" : "default" })} ${invertible ? "text-foreground" : ""}`}
        onclick={onComplete}
      >
        {copy.complete}
      </AlertDialogAction>
      {#if invertible}
        <AlertDialogAction onclick={onCompleteAndUpdate}>
          {copy.completeAndUpdate}
        </AlertDialogAction>
      {/if}
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>
