/**
 * The one-shot “Got it!” note Home shows after a device starts following, with the time of the
 * save it applied. It lives only in the page, so a reload doesn't bring it back.
 */
let applied = $state<{ modified: number }>();

export const syncNotice = {
  get applied(): { modified: number } | undefined {
    return applied;
  },
  dismiss(): void {
    applied = undefined;
  },
  show(modified: number): void {
    applied = { modified };
  },
};
