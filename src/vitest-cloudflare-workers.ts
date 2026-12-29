/**
 * Stands in for `cloudflare:workers` under Vitest, which runs without the Cloudflare adapter. Tests
 * put their bindings on the same global that the adapter uses in dev.
 */
const target = globalThis as { __sveltekit_cloudflare_platform?: { env: object } };

export const env = new Proxy(
  {},
  {
    get: (_target, name): unknown => {
      const { __sveltekit_cloudflare_platform: platform } = target;
      if (!platform) {
        throw new Error("Set __sveltekit_cloudflare_platform before reading env.");
      }
      return Reflect.get(platform.env, name);
    },
  },
);
