<script lang="ts">
  import { page } from "$app/state";

  import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { SyncApplyQuestion } from "#lib/stores/user-state.svelte.js";
  import { syncReceiver } from "#lib/sync/receiver-state.svelte.js";
  import { BACKUP_FILE_PREFIX, downloadJson } from "#lib/utils/download.js";

  import { factsQuestionBody } from "./sync-question-copy.js";
  import SyncTagDialog from "./sync-tag-dialog.svelte";
  import type { SyncDialogAction } from "./sync-tag-dialog.svelte";

  let { question }: { question: SyncApplyQuestion } = $props();

  let open = $state(true);

  const answer = (value: SyncAnswer): void => {
    void syncReceiver.answer(question.id, value);
  };

  const later = (): void => {
    syncReceiver.dismissQuestion();
  };

  const saveOldBackup = (): void => {
    const kept = userState.farmSwitchBackup;
    if (kept) {
      downloadJson(JSON.stringify(kept.backup), BACKUP_FILE_PREFIX);
    }
  };

  /** Closing the dialog any other way is the same as “Not now”. */
  const changed = (next: boolean): void => {
    if (!next) {
      later();
    }
  };

  type QuestionOf<Kind extends SyncApplyQuestion["kind"]> = Extract<
    SyncApplyQuestion,
    { kind: Kind }
  >;

  interface QuestionCopy {
    /** The choices besides “Not now”. */
    actions: SyncDialogAction[];
    body: string;
    title: string;
  }

  const choice = (label: string, value: SyncAnswer, primary = false): SyncDialogAction => ({
    label,
    onclick: () => {
      answer(value);
    },
    ...(primary ? { primary } : {}),
  });

  const farmCopy = ({ farmName }: QuestionOf<"farm">): QuestionCopy => ({
    actions: [
      choice("Nope, it’s a new farm", "new-farm"),
      choice("Yep, same farm", "same-farm", true),
    ],
    body: farmName
      ? `This save file is for ${farmName}, but we can’t tell which farm the progress here belongs to.`
      : "We found a farm in this save file, but we can’t tell which farm the progress here belongs to.",
    title: "Is this the farm you’ve been tracking?",
  });

  const olderSaveCopy = (): QuestionCopy => ({
    actions: [choice("Keep what’s here", "keep"), choice("Go back to it", "accept", true)],
    body: "This save file has less playtime than the last one we read, so it looks like you loaded an older save. Anything you checked off by hand sticks around either way.",
    title: "Go back to an older save file?",
  });

  const factsCopy = (facts: QuestionOf<"facts">): QuestionCopy => ({
    actions: [choice("Keep mine", "keep"), choice("Use the save file", "accept", true)],
    body: factsQuestionBody(facts, page.data.locale),
    title: "Your save file sees this differently",
  });

  const replaceBackupCopy = ({ farmName, savedAt }: QuestionOf<"replace-backup">): QuestionCopy => {
    const date = new Intl.DateTimeFormat(page.data.locale, { dateStyle: "medium" }).format(savedAt);
    return {
      actions: [
        { label: "Save the old one first", onclick: saveOldBackup },
        choice("Replace it", "accept", true),
      ],
      body: farmName
        ? `This save file is a different farm, so we’ll back up the one here. That replaces your backup of ${farmName}, from ${date}.`
        : `This save file is a different farm, so we’ll back up the one here. That replaces your backup from ${date}.`,
      title: "Only one farm backup fits",
    };
  };

  const copy = $derived.by((): QuestionCopy => {
    switch (question.kind) {
      case "farm": {
        return farmCopy(question);
      }
      case "older-save": {
        return olderSaveCopy();
      }
      case "facts": {
        return factsCopy(question);
      }
      case "replace-backup": {
        return replaceBackupCopy(question);
      }
    }
  });
  const actions = $derived([
    { label: /* @wc-context: sync question later */ "Not now", onclick: later },
    ...copy.actions,
  ]);
</script>

<SyncTagDialog bind:open {actions} body={copy.body} onOpenChange={changed} title={copy.title} />
