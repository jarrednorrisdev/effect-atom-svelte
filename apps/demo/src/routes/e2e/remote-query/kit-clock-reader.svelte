<!-- The same live query read with SvelteKit alone, to compare how long its stream stays open. -->
<script lang="ts">
  import { clock } from "./fixtures.remote.ts";

  const ticks = clock();
</script>

<p data-testid="kit-clock">{ticks.current ?? "…"}</p>
