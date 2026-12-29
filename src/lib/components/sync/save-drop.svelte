<script lang="ts">
  import IconLoader2 from "@tabler/icons-svelte-runes/icons/loader-2";
  import IconUpload from "@tabler/icons-svelte-runes/icons/upload";
  import { tick } from "svelte";

  import { isEditing } from "#lib/pwa/safe-reload.js";
  import type { SaveFolderPlatform } from "#lib/sync/save-folders.js";
  import { browserGivesHandles, sourceFromTransfer } from "#lib/sync/save-source.js";
  import type { SaveSource } from "#lib/sync/save-source.js";

  let {
    emphasized = true,
    label,
    onsource,
    platform,
  }: {
    /** Adds the next-action accent, without affecting file delivery or accessibility. */
    emphasized?: boolean;
    label: string;
    /** Takes the save file. Throwing says this one couldn't be read. */
    onsource: (source: SaveSource) => Promise<void>;
    platform: SaveFolderPlatform;
  } = $props();

  let reading = $state(false);
  let dragOver = $state(false);
  let error = $state<null | string>(null);
  let showCantDrag = $state(false);
  let box = $state<HTMLElement>();
  let fileInput = $state<HTMLInputElement>();

  const givesHandles = browserGivesHandles();
  const uid = $props.id();
  const cantDragId = `${uid}-cant-drag`;

  /** For browsers that hand over a pasted file. */
  const pasteSteps = (): string => {
    if (platform === "linux") {
      return "Click the autosave in your file manager and press Ctrl+C. Then come back here and press Ctrl+V.";
    }
    if (platform === "mac") {
      return "Click the autosave in Finder and press Command-C. Then come back here and press Command-V.";
    }
    return "Click the autosave in File Explorer and press Ctrl+C. Then come back here and press Ctrl+V.";
  };

  /** For the rest, which need the file picker. */
  const pickerSteps = (): string => {
    if (platform === "linux") {
      return "Click “Choose the save file”, press Ctrl+L, paste the folder location, and press Enter. Then pick the autosave.";
    }
    if (platform === "mac") {
      return "Click “Choose the save file”, press Shift-Command-G, paste the folder location, and press Return. Then pick the autosave.";
    }
    return "Click “Choose the save file”, paste the folder location into the File name box, and press Enter. Then pick the autosave.";
  };

  const cantDragBody = $derived(givesHandles ? pasteSteps() : pickerSteps());

  const take = async (source: SaveSource | undefined): Promise<void> => {
    if (!source) {
      return;
    }
    reading = true;
    error = null;
    try {
      await onsource(source);
    } catch {
      error = "Hmm, we couldn’t read that one. Pick the newest file that ends in “autosave”.";
    } finally {
      reading = false;
      if (fileInput) {
        fileInput.value = "";
      }
    }
  };

  const handleDrop = async (event: DragEvent): Promise<void> => {
    event.preventDefault();
    dragOver = false;
    await take(await sourceFromTransfer(event.dataTransfer));
  };

  /** A paste anywhere outside a text field counts, as “Can't drag?” promises. */
  const handlePaste = async (event: ClipboardEvent): Promise<void> => {
    if (event.defaultPrevented || isEditing(document.activeElement)) {
      return;
    }
    const { clipboardData } = event;
    if (![...(clipboardData?.items ?? [])].some(({ kind }) => kind === "file")) {
      return;
    }
    // Behind an open panel this box can't take focus or be seen, so the panel's own one takes it.
    if (box?.closest("[inert]")) {
      return;
    }
    event.preventDefault();
    box?.focus();
    await take(await sourceFromTransfer(clipboardData));
  };

  const toggleCantDrag = async (): Promise<void> => {
    showCantDrag = !showCantDrag;
    if (!showCantDrag || !givesHandles) {
      return;
    }
    // A keyboard player has somewhere to paste, & hears how.
    await tick();
    box?.focus();
  };
</script>

<svelte:document onpaste={(event) => void handlePaste(event)} />

<!-- It takes focus so a keyboard player has somewhere to paste. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  bind:this={box}
  class={["save-drop", { "save-drop--emphasized": emphasized, "save-drop--over": dragOver }]}
  role="group"
  tabindex="0"
  aria-label={label}
  aria-describedby={showCantDrag ? cantDragId : undefined}
  ondragover={(event) => {
    event.preventDefault();
    dragOver = true;
  }}
  ondragleave={() => {
    dragOver = false;
  }}
  ondrop={(event) => void handleDrop(event)}
>
  {#if reading}
    <IconLoader2 class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    <span role="status">Reading your save file…</span>
  {:else}
    <IconUpload aria-hidden="true" />
    <span aria-hidden="true">{label}</span>
  {/if}
</div>
{#if error}
  <p class="save-drop__error" role="alert">{error}</p>
{/if}

<button type="button" class="save-drop__link" aria-expanded={showCantDrag} onclick={toggleCantDrag}>
  Can’t drag?
</button>
{#if showCantDrag}
  <div class="save-drop__cant-drag">
    <p id={cantDragId}>{cantDragBody}</p>
    {#if !givesHandles}
      <label class="save-drop__choose">
        Choose the save file
        <input
          bind:this={fileInput}
          class="sr-only"
          type="file"
          accept=".sav"
          onchange={(event) => {
            const file = event.currentTarget.files?.[0];
            void take(file && { file, kind: "file" });
          }}
        />
      </label>
    {/if}
  </div>
{/if}

<style>
  /* Photo-mount corners frame the drop box, as they frame the code. */
  .save-drop {
    position: relative;
    display: flex;
    min-height: 96px;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 14px;
    border: 1px dashed color-mix(in srgb, var(--color-ink-hairline) 50%, transparent);
    font-family: var(--font-annotation);
    font-size: var(--text-xs);
    text-align: center;
  }

  .save-drop:focus-visible {
    outline: 2px solid var(--color-home-accent);
    outline-offset: 2px;
  }

  .save-drop--emphasized {
    border: 2px dashed color-mix(in srgb, var(--color-ink-hairline) 70%, transparent);
  }

  .save-drop--emphasized::before,
  .save-drop--emphasized::after {
    position: absolute;
    width: 10px;
    height: 10px;
    background: var(--color-home-accent);
    content: "";
  }

  .save-drop::before {
    top: -2px;
    left: -2px;
    clip-path: polygon(0 0, 100% 0, 0 100%);
  }

  .save-drop::after {
    right: -2px;
    bottom: -2px;
    clip-path: polygon(100% 0, 100% 100%, 0 100%);
  }

  .save-drop :global(svg) {
    width: 20px;
    height: 20px;
  }

  .save-drop--over {
    border-color: var(--color-home-accent);
    background: color-mix(in srgb, var(--color-home-accent) 8%, transparent);
  }

  .save-drop__error {
    color: var(--destructive);
    font-family: var(--font-annotation);
    font-size: var(--text-xs);
  }

  .save-drop__link {
    width: fit-content;
    min-height: 24px;
    color: var(--color-status-success);
    font-family: var(--font-annotation);
    font-size: var(--text-2xs);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .save-drop__choose {
    display: inline-flex;
    width: fit-content;
    min-height: 32px;
    align-items: center;
    padding: 4px 10px;
    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 60%, transparent);
    background: var(--color-paper-raised);
    font-family: var(--font-body);
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .save-drop__choose:focus-within {
    outline: 2px solid var(--color-home-accent);
    outline-offset: 2px;
  }

  .save-drop__cant-drag {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 12px;
    font-family: var(--font-annotation);
    font-size: var(--text-xs);
  }
</style>
