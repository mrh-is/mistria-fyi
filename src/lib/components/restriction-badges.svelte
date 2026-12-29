<script lang="ts">
  import { page } from "$app/state";

  import { restrictionWeatherIcon } from "#lib/components/icon/icon-maps.js";
  import type { AppIcon } from "#lib/components/icon/icon-maps.js";
  import { Icon } from "#lib/components/icon/index.js";
  import type { DisplayBadges } from "#lib/engine/availability-condition.js";
  import { weathersForSeason } from "#lib/engine/world-state.js";
  import type { Season, Weather } from "#lib/types/tracker-data.js";
  import { seasonLabel, timeRangeLabel, weatherLabel } from "#lib/utils/format.js";

  let {
    badges,
  }: {
    badges: DisplayBadges;
  } = $props();

  const ALL_SEASONS: Season[] = ["spring", "summer", "fall", "winter"];
  const ALL_WEATHERS: Weather[] = ["calm", "inclement", "heavy_inclement", "special"];

  type Chip =
    | { icons: AppIcon[]; kind: "weathers"; label: string }
    | { kind: "seasons"; label: string; seasons: readonly Season[] }
    | { kind: "time"; label: string };

  const isAllSeasons = (seasons: readonly Season[]): boolean =>
    ALL_SEASONS.every((season) => seasons.includes(season));

  const isAllWeathers = (weathers: readonly Weather[], seasons?: readonly Season[]): boolean => {
    const availableWeathers = seasons?.length
      ? [...new Set(seasons.flatMap((season) => weathersForSeason(season)))]
      : ALL_WEATHERS;
    return availableWeathers.every((weather) => weathers.includes(weather));
  };

  let chips: Chip[] = $derived.by(() => {
    const result: Chip[] = [];

    if (badges.seasons && !isAllSeasons(badges.seasons)) {
      result.push({
        kind: "seasons",
        label: badges.seasons.map((season) => seasonLabel(season, page.data.locale)).join(", "),
        seasons: badges.seasons,
      });
    }

    if (badges.weathers && !isAllWeathers(badges.weathers, badges.seasons)) {
      const seasons = badges.seasons ?? [];
      const weathers = ALL_WEATHERS.filter((weather) => badges.weathers?.includes(weather));
      result.push({
        icons: weathers.map((weather) => restrictionWeatherIcon(weather, seasons)),
        kind: "weathers",
        label: weathers
          .map((weather) =>
            weatherLabel(weather, badges.seasons?.length === 1 ? badges.seasons[0] : undefined),
          )
          .join(", "),
      });
    }

    if (badges.timeRange) {
      result.push({
        kind: "time",
        label: timeRangeLabel(badges.timeRange, page.data.locale),
      });
    }

    return result;
  });
</script>

<span class="restriction-badges">
  {#each chips as chip (chip.kind)}
    {#if chip.kind === "seasons"}
      <span class="restriction-chip" title={chip.label}>
        <span class="restriction-chip__label">{chip.label}</span>
        {#each chip.seasons as season (season)}
          <span class="restriction-chip__season" data-season={season} aria-hidden="true">
            <Icon.Season {season} size={14} stroke={2} />
          </span>
        {/each}
      </span>
    {:else if chip.kind === "weathers"}
      <span class="restriction-chip restriction-chip--neutral" title={chip.label}>
        <span class="restriction-chip__label">{chip.label}</span>
        <span class="restriction-chip__icons" aria-hidden="true">
          {#each chip.icons as WeatherIcon (WeatherIcon)}
            <WeatherIcon size={14} stroke={2} />
          {/each}
        </span>
      </span>
    {:else}
      <span class="restriction-chip restriction-chip--neutral" title={chip.label}>
        <span class="restriction-chip__label">{chip.label}</span>
        <span aria-hidden="true"><Icon.Restriction type="clock" size={14} stroke={2} /></span>
      </span>
    {/if}
  {/each}
</span>

<style>
  .restriction-badges {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px;
  }

  .restriction-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 1px;
    height: 22px;
    padding: 0 4px;
    border-radius: var(--radius-lg);
    background: color-mix(in srgb, var(--color-ink-hairline) 18%, transparent);
    color: var(--color-ink-muted);
  }

  .restriction-chip--neutral {
    color: color-mix(in srgb, var(--color-ink-muted) 78%, transparent);
  }

  .restriction-chip__season {
    display: inline-flex;
    line-height: 0;
  }

  .restriction-chip__icons {
    display: inline-flex;
    gap: 1px;
  }

  .restriction-chip__label {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .restriction-chip__season[data-season="spring"] {
    color: var(--color-season-spring);
  }

  .restriction-chip__season[data-season="summer"] {
    color: var(--color-season-summer);
  }

  .restriction-chip__season[data-season="fall"] {
    color: var(--color-season-fall);
  }

  .restriction-chip__season[data-season="winter"] {
    color: var(--color-season-winter);
  }
</style>
