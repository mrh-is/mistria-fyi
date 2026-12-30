<script lang="ts">
  import { toast } from "svelte-sonner";

  import { userState } from "#lib/stores/user-state.svelte.js";
  import { BACKUP_FILE_PREFIX, downloadJson } from "#lib/utils/download.js";

  // Only a save that failed is a toast. States that block every edit (newer data, storage the
  // browser won't read, unreadable data) hold until fixed, so the book shows them as
  // `book/write-blocked-notice.svelte` at the top of the page instead.
  const SUPPRESS_MS = 60_000;
  let suppressedUntil = 0;
  let activeToast: { generation: number; id: number | string } | undefined;
  let deferredTimer: ReturnType<typeof setTimeout> | undefined;

  const dismissActiveToast = (): void => {
    const previous = activeToast;
    activeToast = undefined;
    if (previous) {
      toast.dismiss(previous.id);
    }
  };

  const showToast = (generation: number): void => {
    // A new failed write gets a fresh toast so the live region can announce it again.
    // A locale change updates the current toast in place.
    if (activeToast?.generation !== generation) {
      dismissActiveToast();
    }

    const dismissed = (): void => {
      // Sonner also calls this when we dismiss a toast programmatically.
      if (activeToast?.id !== id) {
        return;
      }
      activeToast = undefined;
      suppressedUntil = Date.now() + SUPPRESS_MS;
      userState.dismissPersistenceWarning();
    };
    // The backup exports what's in memory, so it includes the change that didn't save. It skips the
    // backup reminder's bookkeeping, a storage write that would only fail & raise this again.
    const id = toast.error("We couldn’t save your last change", {
      // Sonner closes the toast on an action without calling onDismiss, so the action counts as one.
      action: {
        label: "Make a backup",
        onClick: () => {
          downloadJson(userState.exportBackup(), BACKUP_FILE_PREFIX);
          dismissed();
        },
      },
      description:
        "Your browser won’t let the field guide store anything. Check your settings to make sure storage isn’t full or turned off. For now, make a backup so you don’t lose your changes.",
      duration: Infinity,
      id: activeToast?.id,
      onDismiss: dismissed,
    });
    activeToast = { generation, id };
  };

  const cancelDeferred = (): void => {
    clearTimeout(deferredTimer);
    deferredTimer = undefined;
  };

  const showDeferred = (): void => {
    deferredTimer = undefined;
    if (userState.persistenceFailed && userState.persistenceFailureKind === "unavailable") {
      showToast(userState.persistenceFailureGeneration);
    }
  };

  $effect(() => {
    const generation = userState.persistenceFailureGeneration;

    if (generation === 0 || userState.persistenceFailureKind !== "unavailable") {
      dismissActiveToast();
      cancelDeferred();
      return;
    }
    const now = Date.now();
    if (now >= suppressedUntil) {
      cancelDeferred();
      showToast(generation);
    } else {
      deferredTimer ??= setTimeout(showDeferred, suppressedUntil - now);
    }
  });
</script>
