import { ensureTurnstileScript } from "#lib/turnstile.js";

const TURNSTILE_SITE_KEY = "0x4AAAAAAEjKeNTnEDdgRcXX";

/** The bot check in the feedback form: its Turnstile widget, & the token a report needs. */
class TurnstileWidget {
  /** Whether the check failed to load or run, so the form can't be sent from here. */
  error = $state(false);
  /** Whether the check needs the player to do something, so it has to show. */
  interactive = $state(false);
  ready = $state(false);
  token = $state("");
  #widgetId = $state<string | undefined>();
  #generation = 0;

  /** Loads Turnstile's script, then draws the widget, unless a later call has replaced this one. */
  async load(container: HTMLDivElement): Promise<void> {
    this.#generation += 1;
    const generation = this.#generation;
    try {
      await ensureTurnstileScript();
    } catch {
      if (generation === this.#generation) {
        this.error = true;
      }
      return;
    }
    if (generation === this.#generation && container.isConnected) {
      this.#render(container);
    }
  }

  remove(): void {
    if (this.#widgetId !== undefined && globalThis.turnstile) {
      globalThis.turnstile.remove(this.#widgetId);
    }
    this.#widgetId = undefined;
    this.#clear();
  }

  /** Asks for a new token, since each one works once. */
  reset(): void {
    if (this.#widgetId !== undefined && globalThis.turnstile) {
      globalThis.turnstile.reset(this.#widgetId);
      this.token = "";
      this.ready = false;
      this.interactive = false;
    }
  }

  #clear(): void {
    this.token = "";
    this.ready = false;
    this.error = false;
    this.interactive = false;
  }

  #render(container: HTMLDivElement): void {
    if (!globalThis.turnstile || !container.isConnected) {
      return;
    }
    if (this.#widgetId !== undefined) {
      globalThis.turnstile.remove(this.#widgetId);
    }
    this.#clear();
    this.#widgetId = globalThis.turnstile.render(container, {
      "before-interactive-callback": () => {
        this.interactive = true;
      },
      callback: (token: string) => {
        this.token = token;
        this.ready = true;
        this.interactive = false;
      },
      "error-callback": () => {
        this.#clear();
        this.error = true;
      },
      "expired-callback": () => {
        this.token = "";
        this.ready = false;
      },
      sitekey: TURNSTILE_SITE_KEY,
      theme: "auto",
    });
  }
}

export { TurnstileWidget };
