<script lang="ts">
  import { SEASON_ICON } from "#lib/components/icon/icon-maps.js";
  import type { IconProps } from "#lib/components/icon/icon-maps.js";
  import type { Season } from "#lib/types/tracker-data.js";

  interface Props extends IconProps {
    season: Season;
  }

  let { season, ...rest }: Props = $props();

  /** The sun's short rays look thin beside the other icons at the same stroke. */
  const SUMMER_STROKE_SCALE = 1.5;
  const stroke = $derived(
    season === "summer" ? SUMMER_STROKE_SCALE * Number(rest.stroke ?? 2) : rest.stroke,
  );
  const fallClass = $derived(season === "fall" ? "-scale-y-100 rotate-90" : "");

  const IconComp = $derived(SEASON_ICON[season]);
</script>

<IconComp {...rest} {stroke} class={`${rest.class ?? ""} ${fallClass}`.trim()} />
