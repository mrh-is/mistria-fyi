<script lang="ts">
  import DialogCloseButton from "#lib/components/dialog-close-button.svelte";
  import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
  } from "#lib/components/ui/dialog/index.js";

  let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<Dialog bind:open>
  <DialogContent class="max-w-md" showCloseButton={false}>
    <DialogHeader>
      <DialogTitle>Built with AI assistance</DialogTitle>
    </DialogHeader>
    <div class="flex flex-col gap-3 text-sm text-muted-foreground">
      <p>
        The Mistria Field Guide is developed with the help of AI coding tools. AI agents write code,
        review pull requests, & help maintain the project, under the supervision of humans (well,
        just one human).
      </p>
      <p>
        Using the app will never cause your data to be sent to an AI service. The one exception is
        that if you choose to submit feedback, your message & game progress (if you choose to
        include it) will probably be seen by an AI.
        <strong class="text-foreground">Your email will never be sent.</strong>
      </p>
      <p>
        If this changes how you feel about this app, I respect that, & I want you to be able to make
        that choice with full information. To see the full details of how AI works in this project,
        you can check out
        <a
          href="https://github.com/mrh-is/mistria-fyi"
          target="_blank"
          rel="noopener noreferrer"
          class="underline hover:text-foreground"
        >
          the GitHub repo
        </a>, or
        <a href="mailto:michael@mistria.fyi" class="underline hover:text-foreground">
          drop me a line
        </a>.
      </p>
    </div>
    <DialogCloseButton />
  </DialogContent>
</Dialog>
