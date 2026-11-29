<!-- A query.live as an atom: pushes, reconnect, and what happens to the stream once unmounted. -->
<script lang="ts">
  import ClockReader from "../clock-reader.svelte";

  let shown = $state(true);
</script>

<h1>live</h1>
<button onclick={() => (shown = !shown)}>{shown ? "unmount" : "mount"}</button>
{#if shown}
  <ClockReader />
{/if}
