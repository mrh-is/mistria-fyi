<script lang="ts">
  import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
    DialogTrigger,
  } from "./index.js";

  let { onsubmit }: { onsubmit: (event: SubmitEvent) => void } = $props();
</script>

<form {onsubmit}>
  <Dialog>
    <DialogTrigger>Open details</DialogTrigger>
    <DialogContent portalProps={{ disabled: true }}>
      <DialogTitle>Details</DialogTitle>
      <DialogDescription>Details about this form.</DialogDescription>
      <DialogClose>Done</DialogClose>
      <DialogClose type="submit">Save</DialogClose>
    </DialogContent>
  </Dialog>
</form>
