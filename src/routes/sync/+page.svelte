<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import IconDeviceDesktop from "@tabler/icons-svelte-runes/icons/device-desktop";
  import IconDeviceMobile from "@tabler/icons-svelte-runes/icons/device-mobile";
  import IconPencil from "@tabler/icons-svelte-runes/icons/pencil";
  import { onDestroy, onMount, tick } from "svelte";

  import PageHeader from "#lib/components/page-header.svelte";
  import StatusNote from "#lib/components/status-note.svelte";
  import SyncTagDialog from "#lib/components/sync/sync-tag-dialog.svelte";
  import {
    downloadProgressBackup,
    trackingReminders,
  } from "#lib/controllers/tracking-reminders.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import { currentDevice } from "#lib/sync/device.js";
  import { parseFollowLink } from "#lib/sync/follow/codes.js";
  import type { FollowKey } from "#lib/sync/follow/codes.js";
  import { syncNotice } from "#lib/sync/notice.svelte.js";
  import { browserGivesHandles } from "#lib/sync/save-source.js";
  import { followCode, stopSyncing, switchCode } from "#lib/sync/sharing.js";
  import type { FollowOutcome } from "#lib/sync/sharing.js";
  import { retryPendingRetires } from "#lib/sync/sharing/retires.js";
  import { localizedHref } from "#lib/utils/localized-href.js";

  import ComputerSetup from "./computer-setup.svelte";
  import FollowSetup from "./follow-setup.svelte";
  import OnlySaveNote from "./only-save-note.svelte";
  import WhereChoice from "./where-choice.svelte";

  /** How often a code with no save waiting checks again, in milliseconds. */
  const WAITING_POLL_MS = 30_000;

  let device = $state(currentDevice());
  let override = $state<"computer" | "phone">();
  const computer = $derived(override === undefined ? device.computer : override === "computer");

  type View = "computer" | "follow" | "start";
  let ready = $state(false);
  let view = $state<View>("start");
  /** The followed key lives only here until the first save applies (docs/sync.md § Following). */
  let key = $state<FollowKey | undefined>();
  let outcome = $state<FollowOutcome | undefined>();
  let pending = $state(false);
  let alreadyHere = $state(false);
  let announcement = $state("");

  let freshOpen = $state(false);
  let chromeTipOpen = $state(false);
  let iosOpen = $state(false);
  let iosSteps = $state(false);
  let switchOpen = $state(false);
  let switchKey: FollowKey | undefined;
  let freshConfirmed = false;
  let iosAnswered = false;
  let afterGates: (() => void) | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let retryPoll: (() => void) | undefined;
  let destroyed = false;
  /** Bumped whenever the player leaves the follow flow, so a request already running can't apply. */
  let followGeneration = 0;

  const lane = $derived(userState.syncLane);

  const announce = (message: string): void => {
    announcement = message;
  };

  const startComputer = (): void => {
    view = "computer";
    chromeTipOpen = !browserGivesHandles();
  };

  const copyPageLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(page.url.href);
    } catch {
      // Leave the tip open so the player can retry or copy the address by hand.
    }
  };

  /** Runs `next` once the iOS question & the fresh-start warning, where they apply, are settled. */
  const throughGates = (next: () => void, ios: boolean): void => {
    afterGates = next;
    if (ios && device.iosBrowser && !iosAnswered) {
      iosOpen = true;
      return;
    }
    if (userState.syncLane === undefined && userState.hasAnyProgress && !freshConfirmed) {
      freshOpen = true;
      return;
    }
    afterGates = undefined;
    next();
  };

  const continueGates = (): void => {
    const next = afterGates;
    if (next) {
      throughGates(next, view === "follow");
    }
  };

  /** Sends a request & settles its answer, unless the player has moved on by then. */
  const request = async (
    send: () => Promise<FollowOutcome>,
    current: () => boolean,
    retry: () => void,
  ): Promise<void> => {
    pending = true;
    const result = await send();
    if (current()) {
      pending = false;
      settle(result, retry);
    }
  };

  const follow = async (): Promise<void> => {
    const following = key;
    if (!following) {
      return;
    }
    const generation = followGeneration;
    // Only the code still on this page, in the follow flow, may erase & start the lane.
    const current = () => !destroyed && generation === followGeneration && key === following;
    await request(
      () => followCode(following, current),
      current,
      () => void follow(),
    );
  };

  /** Leaves the follow flow: forgets the key, stops checking, & orphans any request in flight. */
  const cancelFollow = (): void => {
    followGeneration++;
    key = undefined;
    outcome = undefined;
    pending = false;
    stopPolling();
  };

  const settle = (result: FollowOutcome, retry: () => void): void => {
    outcome = result;
    if (result.kind === "applied") {
      stopPolling();
      syncNotice.show(result.save.modified);
      void goto(localizedHref(""));
      return;
    }
    if (result.kind === "empty") {
      retryPoll = retry;
      startPolling();
    } else {
      stopPolling();
    }
  };

  const startPolling = (): void => {
    if (poll !== undefined) {
      return;
    }
    poll = setInterval(() => {
      if (!pending) {
        retryPoll?.();
      }
    }, WAITING_POLL_MS);
  };

  const stopPolling = (): void => {
    if (poll !== undefined) {
      clearInterval(poll);
    }
    poll = undefined;
    retryPoll = undefined;
  };

  /** A device that already follows a code goes home for the same one & asks before a new one. */
  const replaceKey = (followed: string, next: FollowKey): void => {
    if (followed === next) {
      void goto(localizedHref(""));
      return;
    }
    switchKey = next;
    switchOpen = true;
  };

  const handleKey = (next: FollowKey): void => {
    const current = userState.syncLane;
    if (current?.kind === "computer") {
      alreadyHere = true;
    } else if (current?.kind === "following") {
      replaceKey(current.key, next);
    } else {
      key = next;
      outcome = undefined;
      view = "follow";
      throughGates(() => void follow(), true);
    }
  };

  const switchFollow = async (following: FollowKey, generation: number): Promise<void> => {
    const current = () => !destroyed && generation === followGeneration;
    await request(
      () => switchCode(following, current),
      current,
      () => void switchFollow(following, generation),
    );
  };

  const confirmSwitch = async (): Promise<void> => {
    switchOpen = false;
    if (!switchKey) {
      return;
    }
    // Each confirmed switch orphans the previous one's retries, so only the newest code can apply.
    stopPolling();
    const generation = ++followGeneration;
    await switchFollow(switchKey, generation);
  };

  const stop = async (): Promise<void> => {
    await stopSyncing();
    void goto(localizedHref("data"));
  };

  const backup = (): void => {
    downloadProgressBackup();
  };

  const trackByHand = async (): Promise<void> => {
    cancelFollow();
    if (await trackingReminders.chooseHandTracking()) {
      void goto(localizedHref(""));
    }
  };

  /** Reads a code from the link & strips it, so the key never lingers in the address bar or history. */
  const takeFollowLink = (): FollowKey | undefined => {
    const fromLink = parseFollowLink(page.url.href);
    if (page.url.hash !== "") {
      void goto(page.url.pathname + page.url.search, {
        replace: true,
        shallow: true,
        state: page.state,
      });
    }
    return fromLink;
  };

  /** Opens the view for how this device already syncs, or else for the kind of device it is. */
  const showLane = (): void => {
    const current = userState.syncLane;
    if (current?.kind === "computer") {
      view = "computer";
    } else if (current?.kind === "following" || !computer) {
      view = "follow";
    }
  };

  const init = (): void => {
    device = currentDevice();
    const fromLink = takeFollowLink();
    void retryPendingRetires();
    showLane();
    ready = true;
    if (fromLink) {
      handleKey(fromLink);
    } else if (view === "follow" && userState.syncLane === undefined) {
      throughGates(() => {}, true);
    }
  };

  onMount(() => {
    // The root layout loads stored progress in its own `onMount`, which runs after this one.
    void (async () => {
      await tick();
      init();
    })();
  });

  onDestroy(() => {
    destroyed = true;
    stopPolling();
    if (ready) {
      userState.cancelLaneChoice();
    }
  });
</script>

<PageHeader title="Sync your save file" />

<div class="sync-page">
  <div class="sr-only" role="status" aria-live="polite">{announcement}</div>

  {#if !ready}
    <!-- Nothing renders until stored progress has loaded, so no lane flashes the wrong view. -->
  {:else if userState.syncBlocked}
    <StatusNote tone="warning">
      <p>
        Before we can sync your save file, this device’s data needs a look. Head to Data to sort it
        out.
      </p>
      <a class="underline" href={localizedHref("data")}>Data management</a>
    </StatusNote>
  {:else if alreadyHere}
    <StatusNote tone="success">Your save file is already on this computer.</StatusNote>
    <ComputerSetup {announce} linkOrigin={page.url.origin} />
  {:else if view === "computer"}
    <ComputerSetup {announce} linkOrigin={page.url.origin} />
  {:else if view === "follow"}
    <FollowSetup
      onkey={handleKey}
      onstop={stop}
      {outcome}
      {pending}
      showStop={lane?.kind === "following"}
    />
    <OnlySaveNote {computer} />
    <div class="sync-page__small">
      {#if lane === undefined}
        <button type="button" class="sync-small-button" onclick={trackByHand}>
          <IconPencil aria-hidden="true" />
          I’ll track it all by hand
        </button>
      {/if}
      {#if computer || lane === undefined}
        <button
          type="button"
          class="sync-small-button"
          onclick={() => {
            cancelFollow();
            override = "computer";
            view = "start";
          }}
        >
          <IconDeviceDesktop aria-hidden="true" />
          On a computer?
        </button>
      {/if}
    </div>
  {:else}
    <h2 class="sync-page__title">Where’s your save file?</h2>
    <WhereChoice
      mac={device.mac}
      onother={() => {
        view = "follow";
        throughGates(() => undefined, true);
      }}
      onhere={() => {
        cancelFollow();
        throughGates(startComputer, false);
      }}
      onhand={trackByHand}
    />
    <OnlySaveNote {computer} />
    <div class="sync-page__small">
      <button
        type="button"
        class="sync-small-button"
        onclick={() => {
          override = "phone";
          view = "follow";
          throughGates(() => undefined, true);
        }}
      >
        <IconDeviceMobile aria-hidden="true" />
        On a phone?
      </button>
    </div>
  {/if}
</div>

<SyncTagDialog
  bind:open={chromeTipOpen}
  title="Let Chrome do this for you"
  body="In Chrome or Edge, we can sync your save file every time you sleep, no dropping it in again."
  actions={[
    {
      label: "I’ll stick with this browser",
      onclick: () => {
        chromeTipOpen = false;
      },
    },
    { label: "Copy this page’s link", onclick: () => void copyPageLink(), primary: true },
  ]}
>
  <p>Copy this page’s link, then paste it into Chrome or Edge.</p>
</SyncTagDialog>

<SyncTagDialog
  bind:open={freshOpen}
  title="FYI, this is a fresh start"
  body="You’ll be starting fresh by syncing your save file, which means anything you’ve tracked on this device will be cleared. Your save file will check off nearly everything on its own, but you can make a quick backup first if you’d like."
  actions={[
    { label: "Make a backup", onclick: backup },
    {
      label: "I’m ready to start anew",
      onclick: () => {
        freshConfirmed = true;
        freshOpen = false;
        continueGates();
      },
      primary: true,
    },
    {
      label: "Cancel",
      onclick: () => {
        freshOpen = false;
        afterGates = undefined;
        cancelFollow();
        view = computer ? "start" : "follow";
        if (!computer) void goto(localizedHref(""));
      },
    },
  ]}
/>

<SyncTagDialog
  bind:open={iosOpen}
  title="Quick question: here, or the home screen app?"
  body="Safari can clear a site’s data if you don’t visit for a week. The home screen app hangs on to it."
  actions={[
    {
      label: `Sync in ${device.browserName}`,
      onclick: () => {
        iosAnswered = true;
        iosOpen = false;
        continueGates();
      },
    },
    ...(iosSteps
      ? []
      : [
          {
            label: "I’ll use the app",
            onclick: () => {
              iosSteps = true;
            },
            primary: true,
          },
        ]),
  ]}
>
  {#if iosSteps}
    <p>
      Tap Share, then “Add to Home Screen”. Open the field guide from your home screen, tap “Sync
      from my farm automagically”, and scan the code there.
    </p>
  {/if}
</SyncTagDialog>

<SyncTagDialog
  bind:open={switchOpen}
  title="Sync this save file instead?"
  body="This device will start getting a different save file. If it’s a different farm, we’ll back up the current one, but only one backup fits, so you might want to make your own first."
  actions={[
    { label: "Make a backup", onclick: backup },
    { label: "Switch it", onclick: () => void confirmSwitch(), primary: true },
    {
      label: "Cancel",
      onclick: () => {
        switchOpen = false;
      },
    },
  ]}
/>

<style>
  .sync-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 18px 16px 28px;
  }

  .sync-page__title {
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    font-style: italic;
    line-height: 1.15;
  }

  .sync-page__small {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Small hairline buttons for the overrides & the Mac option, findable without competing. */
  :global(.sync-small-button) {
    display: inline-flex;
    width: fit-content;
    min-height: 32px;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 60%, transparent);
    background: var(--color-paper-raised);
    font-family: var(--font-body);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  :global(.sync-small-button svg) {
    width: 14px;
    height: 14px;
  }

  :global(.sync-small-button:is(:hover, :focus-visible, :focus-within)) {
    outline: 2px solid var(--color-home-accent);
    outline-offset: 2px;
  }

  @media (max-width: 767px) {
    :global(.sync-small-button) {
      min-height: 44px;
    }
  }
</style>
