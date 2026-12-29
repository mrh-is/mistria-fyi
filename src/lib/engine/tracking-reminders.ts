import type { TrackingLane, TrackingReminders } from "#lib/sync/lane-state.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { MS_PER_DAY } from "#lib/utils/units.js";

/**
 * When the data-loss reminders show (`docs/app-architecture.md` § Tracking lanes). Safari can clear
 * a site's data after seven days of use without a visit, and the page can't see that clock, so the
 * home-screen nudge keeps its own: it returns once this long has passed since it last showed, and
 * only if progress changed meanwhile.
 */
const INSTALL_NUDGE_COOLDOWN_DAYS = 3;
const INSTALL_NUDGE_COOLDOWN_MS = INSTALL_NUDGE_COOLDOWN_DAYS * MS_PER_DAY;

/** How many more facts tracked by hand earn another backup suggestion. */
const BACKUP_SUGGESTION_INTERVAL = 100;

/**
 * What prompts the home-screen nudge: choosing to track by hand, opening the app, or finishing a
 * section or category.
 */
type InstallNudgeMoment = "lane-chosen" | "milestone" | "open";

interface InstallNudgeContext {
  /** A {@link progressFingerprint} of progress now. */
  readonly fingerprint: string;
  readonly hasAnyProgress: boolean;
  /** An iPhone or iPad browser, not the home screen app, which keeps its own storage. */
  readonly iosBrowser: boolean;
  readonly lane: TrackingLane | undefined;
  readonly now: number;
  readonly reminders: DeepReadonly<TrackingReminders> | undefined;
}

/**
 * Whether the home-screen nudge shows at `moment`. It never shows outside an iOS browser, before a
 * lane is chosen, or once the player says they've installed the app. Choosing to track by hand
 * always shows it. Otherwise it shows the first time there's progress to lose, then again only
 * after the cooldown & a change to progress since it last showed.
 */
const shouldNudgeInstall = (moment: InstallNudgeMoment, context: InstallNudgeContext): boolean => {
  const { iosBrowser, lane, reminders } = context;
  if (!iosBrowser || lane === undefined) {
    return false;
  }
  const install = reminders?.install;
  if (install?.dismissed) {
    return false;
  }
  if (moment === "lane-chosen") {
    return true;
  }
  return context.hasAnyProgress && shouldRepeatInstallNudge(install, context);
};

const shouldRepeatInstallNudge = (
  install: NonNullable<InstallNudgeContext["reminders"]>["install"],
  context: InstallNudgeContext,
): boolean => {
  if (install?.shownAt === undefined) {
    return true;
  }
  const elapsed = context.now - install.shownAt;
  // A clock set back past the last showing can't prove the cooldown is still running.
  const cooled = elapsed < 0 || elapsed >= INSTALL_NUDGE_COOLDOWN_MS;
  return cooled && install.fingerprint !== context.fingerprint;
};

interface BackupSuggestionContext {
  /** How many facts progress holds now. */
  readonly factCount: number;
  readonly lane: TrackingLane | undefined;
  readonly reminders: DeepReadonly<TrackingReminders> | undefined;
}

/**
 * Whether to suggest downloading a backup: only on the manual lane, where nothing else holds the
 * progress, once it holds {@link BACKUP_SUGGESTION_INTERVAL} more facts than at the last suggestion
 * or download. A device that never had one counts from zero.
 */
const shouldSuggestBackup = ({ factCount, lane, reminders }: BackupSuggestionContext): boolean => {
  if (lane !== "manual") {
    return false;
  }
  return factCount - (reminders?.backupFacts ?? 0) >= BACKUP_SUGGESTION_INTERVAL;
};

/** FNV-1a's published 32-bit constants. */
const FNV_OFFSET_BASIS = 0x81_1c_9d_c5;
const FNV_PRIME = 0x01_00_01_93;
/** The largest base `toString` writes, so the digest is as short as it can be. */
const BASE_36 = 36;

/**
 * A short, stable digest of progress facts (`progressFacts`), so a reminder can tell whether
 * progress changed since it showed without storing a copy. FNV-1a over the sorted facts.
 */
const progressFingerprint = (facts: ReadonlyMap<string, string>): string => {
  let hash = FNV_OFFSET_BASIS;
  for (const key of [...facts.keys()].toSorted()) {
    for (const char of `${key}=${facts.get(key)};`) {
      hash ^= char.codePointAt(0) ?? 0;
      hash = Math.imul(hash, FNV_PRIME) >>> 0;
    }
  }
  return `${facts.size.toString(BASE_36)}-${hash.toString(BASE_36)}`;
};

export {
  BACKUP_SUGGESTION_INTERVAL,
  INSTALL_NUDGE_COOLDOWN_MS,
  progressFingerprint,
  shouldNudgeInstall,
  shouldSuggestBackup,
};
export type { BackupSuggestionContext, InstallNudgeContext, InstallNudgeMoment };
