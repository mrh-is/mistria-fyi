<script lang="ts">
  import { SITE_NAME, SITE_ORIGIN } from "#lib/data/page-metadata.js";
  import { localizePath, stripLocale } from "#lib/i18n/locale-path.js";
  import { LOCALE_CODES } from "#lib/types/locale.js";

  import type { PageMetadata } from "#lib/data/page-metadata.js";

  let { metadata, pathname }: { metadata: PageMetadata; pathname: string } = $props();
  let canonicalUrl = $derived(new URL(pathname, SITE_ORIGIN).href);
  let title = $derived(
    metadata.title === SITE_NAME ? SITE_NAME : `${metadata.title} — ${SITE_NAME}`,
  );
  // The `hreflang` alternates for every locale this same page is available in. The current locale
  // is included on purpose: a page must list itself alongside the others for the set to be valid,
  // matching what `sitemap.xml` emits.
  let alternateLocaleHrefs = $derived(
    LOCALE_CODES.map((locale) => ({ href: localizePath(pathname, locale), locale })),
  );
  // The bare path picks each visitor's locale (cookie, then browser languages, then English), which
  // is what `x-default` asks for.
  let defaultHref = $derived(new URL(stripLocale(pathname), SITE_ORIGIN).href);
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={metadata.description} />
  <link rel="canonical" href={canonicalUrl} />
  {#each alternateLocaleHrefs as alternate (alternate.locale)}
    <link
      rel="alternate"
      hreflang={alternate.locale}
      href={new URL(alternate.href, SITE_ORIGIN).href}
    />
  {/each}
  <link rel="alternate" hreflang="x-default" href={defaultHref} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={metadata.description} />
  <meta property="og:url" content={canonicalUrl} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content={SITE_NAME} />
  <meta property="og:image" content="{SITE_ORIGIN}/og-image.png" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta
    property="og:image:alt"
    content="Mistria Field Guide showing an Everything progress stripe at 27% completion."
  />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="{SITE_ORIGIN}/og-image.png" />
  <meta
    name="twitter:image:alt"
    content="Mistria Field Guide showing an Everything progress stripe at 27% completion."
  />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={metadata.description} />
  {#if metadata.robots}
    <meta name="robots" content={metadata.robots} />
  {/if}
</svelte:head>
