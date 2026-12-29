<script lang="ts">
  import XIcon from "@tabler/icons-svelte-runes/icons/x";

  import { DialogClose } from "#lib/components/ui/dialog/index.js";
</script>

<!--
  The `ui/` `DialogContent` close button hardcodes an English "Close", so dialogs pass
  `showCloseButton={false}` and render this one, which matches its placement & styling.
-->
<DialogClose
  class="absolute inset-e-4 top-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
>
  <XIcon />
  <span class="sr-only">Close</span>
</DialogClose>
