<script lang="ts">
  import IconRotate from "@tabler/icons-svelte-runes/icons/rotate";
  import IconTrash from "@tabler/icons-svelte-runes/icons/trash";

  import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
  } from "#lib/components/ui/alert-dialog/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { userState } from "#lib/stores/user-state.svelte.js";

  import DataCard from "./data-card.svelte";

  let { open = $bindable(false) }: { open?: boolean } = $props();
  let resetDialogOpen = $state(false);

  const handleReset = () => {
    userState.resetProgress();
    resetDialogOpen = false;
  };
</script>

<DataCard bind:open title="Danger zone" summary="Erase all tracked progress." variant="danger">
  <AlertDialog bind:open={resetDialogOpen}>
    <AlertDialogTrigger>
      {#snippet child({ props })}
        <Button class="w-full" variant="outline" {...props}>
          <IconRotate />
          Reset all progress
        </Button>
      {/snippet}
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Reset all progress?</AlertDialogTitle>
        <AlertDialogDescription>
          This will erase all your tracked progress. This cannot be undone.
          {#if userState.syncLane !== undefined}
            Your save file will fill most of it back in, so you’ll stay synced.
          {/if}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>
          <!-- @wc-context: settings spoilers cancel -->Never mind
        </AlertDialogCancel>
        <AlertDialogAction
          class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          onclick={handleReset}
        >
          <IconTrash />
          Yes, reset everything
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</DataCard>
