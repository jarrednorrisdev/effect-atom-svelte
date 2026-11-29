<!-- The same live query read with SvelteKit alone: the baseline for how long a stream stays open
     once its reader unmounts. -->
<script lang="ts">
  import KitClockReader from "../kit-clock-reader.svelte";

  let shown = $state(true);
</script>

<h1>live-kit</h1>
<button onclick={() => (shown = !shown)}>{shown ? "unmount" : "mount"}</button>
{#if shown}
  <KitClockReader />
{/if}
