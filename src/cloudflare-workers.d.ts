// The bindings the Cloudflare adapter exposes through `cloudflare:workers`, which replaced
// SvelteKit 2's `event.platform.env`. See https://developers.cloudflare.com/workers/runtime-apis/bindings/
declare module "cloudflare:workers" {
  interface KVNamespace {
    readonly delete: (key: string) => Promise<void>;
    readonly get: (key: string) => Promise<null | string>;
    readonly put: (key: string, value: string, options?: KVNamespacePutOptions) => Promise<void>;
  }

  interface KVNamespacePutOptions {
    readonly expiration?: number;
    readonly expirationTtl?: number;
  }

  export const env: {
    /** Absent in Previews (`cloudflare.config.ts`); callers must handle that. */
    FEEDBACK_EMAIL_STORE?: KVNamespace;
    /** The GitHub App’s ID (or client ID). Non-secret; all three App settings are required. */
    GITHUB_APP_ID?: string;
    /** The App's installation on this repository. Non-secret. */
    GITHUB_APP_INSTALLATION_ID?: string;
    /** Secret, production only: the App's private key as a PKCS#8 PEM (`BEGIN PRIVATE KEY`). */
    GITHUB_APP_PRIVATE_KEY?: string;
    TURNSTILE_SECRET_KEY: string;
  };
}
