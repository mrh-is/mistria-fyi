<script lang="ts">
  import IconChevronRight from "@tabler/icons-svelte-runes/icons/chevron-right";

  import SaveDrop from "#lib/components/sync/save-drop.svelte";
  import SaveFolderPath from "#lib/components/sync/save-folder-path.svelte";
  import { readSaveFile } from "#lib/sync/read-save.js";
  import type { ReadSave } from "#lib/sync/read-save.js";
  import { AUTOSAVE_EXAMPLE, platformOf } from "#lib/sync/save-folders.js";
  import type { SaveFolderInstall } from "#lib/sync/save-folders.js";
  import { fileOf } from "#lib/sync/save-source.js";
  import type { SaveSource } from "#lib/sync/save-source.js";
  import { messageParts } from "#lib/utils/message-parts.js";

  let {
    hint = null,
    onread,
  }: {
    /** Shown above the drop box after “Hmm, no, try that again”. */
    hint?: null | string;
    onread: (save: ReadSave, source: SaveSource) => void;
  } = $props();

  let install = $state<SaveFolderInstall>("windows");
  let showOtherPlatforms = $state(false);
  let copied = $state(false);
  let showHelp = $state(false);

  const platform = $derived(platformOf(install));
  const openParts = $derived(
    messageParts<"file">((slot) => {
      const file = slot("file");
      if (platform === "linux") {
        return `Now open your file manager, press Ctrl+L, paste that, and press Enter. It should take you to a folder with files like ${file}. Drag that autosave file into this box:`;
      }
      if (platform === "mac") {
        return `Now open Finder, press Shift-Command-G, paste that, and press Return. It should take you to a folder with files like ${file}. Drag that autosave file into this box:`;
      }
      return `Now open File Explorer and paste that into the address bar at the top. It should take you to a folder with files like ${file}. Drag that autosave file into this box:`;
    }),
  );

  const read = async (source: SaveSource): Promise<void> => {
    onread(await readSaveFile(await fileOf(source)), source);
  };
</script>

<div class="find">
  <p>
    Gonna be honest, this is the weirdest part of the setup. But once you’re done here, it’s smooth
    sailing!
  </p>

  <div class={["find__half", { "find__half--active": !copied }]}>
    <p>First, copy this folder location:</p>
    <SaveFolderPath {install} bind:copied />
    {#if showOtherPlatforms}
      <div class="find__platforms" role="radiogroup" aria-label="On Linux, Steam Deck, or a Mac?">
        {#each
          [
            ["windows", "Windows"],
            ["linux", "Linux & Steam Deck"],
            ["mac", "Mac"],
            ["crossover", "Mac, with CrossOver"],
          ] as const as [value, label] (value)
        }
          <button
            type="button"
            role="radio"
            aria-checked={install === value}
            class="find__platform"
            onclick={() => {
              install = value;
            }}
          >
            {label}
          </button>
        {/each}
      </div>
      {#if platform === "linux"}
        <p class="find__hint">
          Not there? Look in your Steam library’s steamapps/compatdata/2142790 folder.
        </p>
      {/if}
    {:else}
      <button
        type="button"
        class="find__text-button"
        onclick={() => {
          showOtherPlatforms = true;
        }}
      >
        On Linux, Steam Deck, or a Mac? <span aria-hidden="true">→</span>
      </button>
    {/if}
  </div>

  <div class={["find__half", { "find__half--active": copied }]}>
    <p>
      {#each openParts as part, index (index)}
        {#if typeof part === "string"}{part}{:else}<code>{AUTOSAVE_EXAMPLE}</code>{/if}
      {/each}
    </p>
    {#if hint}
      <p class="find__hint" role="status">{hint}</p>
    {/if}
    <SaveDrop
      label={copied ? "Drop your autosave here" : "When you’ve found your autosave, drop it here."}
      emphasized={copied}
      onsource={read}
      {platform}
    />

    <button
      type="button"
      class="find__help-toggle"
      aria-expanded={showHelp}
      onclick={() => {
        showHelp = !showHelp;
      }}
    >
      <IconChevronRight class={showHelp ? "rotate-90" : ""} aria-hidden="true" />
      Can’t find it?
    </button>
    {#if showHelp}
      <div class="find__help">
        <p>
          Make sure you pasted it into the address bar at the very top of File Explorer, not the
          search box.
        </p>
        {#if platform === "linux"}
          <p>Not there? Look in your Steam library’s steamapps/compatdata/2142790 folder.</p>
        {/if}
        <p>
          Still nothing? Press the Windows key + R, paste the same folder location, and press Enter.
          (That only opens a folder. Never paste anything else into that box, from us or anyone.)
        </p>
      </div>
    {/if}
  </div>
</div>

<style>
  .find {
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-family: var(--font-body);
    font-size: var(--text-sm);
    line-height: 1.45;
  }

  /* Emphasis guides the next action; both halves stay readable and usable. */
  .find__half {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 11px;
    border-left: 1px solid color-mix(in srgb, var(--color-ink-hairline) 45%, transparent);
    color: var(--color-ink-muted);
  }

  .find__half--active {
    border-left: 3px solid var(--color-home-accent);
    padding-left: 9px;
    color: var(--color-ink);
  }

  .find code {
    font-family: var(--font-data);
    font-size: var(--text-2xs);
    overflow-wrap: anywhere;
  }

  .find__platforms {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .find__platform {
    min-height: 32px;
    padding: 4px 10px;
    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 50%, transparent);
    font-family: var(--font-controls);
    font-size: var(--text-3xs);
  }

  .find__platform[aria-checked="true"] {
    border-color: var(--color-home-accent);
    color: var(--color-home-accent-foreground);
    background: var(--color-home-accent);
  }

  .find__text-button,
  .find__help-toggle {
    display: inline-flex;
    width: fit-content;
    min-height: 32px;
    align-items: center;
    gap: 4px;
    font-family: var(--font-annotation);
    font-size: var(--text-2xs);
  }

  .find__help-toggle :global(svg) {
    width: 14px;
    height: 14px;
    transition: rotate 120ms ease-out;
  }

  .find__hint {
    font-family: var(--font-annotation);
    font-size: var(--text-xs);
  }

  .find__help {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 12px;
    font-family: var(--font-annotation);
    font-size: var(--text-xs);
  }

  @media (prefers-reduced-motion: reduce) {
    .find__help-toggle :global(svg) {
      transition-duration: 0.01ms;
    }
  }
</style>
