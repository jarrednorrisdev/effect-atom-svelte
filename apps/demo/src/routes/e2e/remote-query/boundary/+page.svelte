<!-- useAtomSuspense under a boundary with no pending snippet: the server waits for the query. -->
<script lang="ts">
  import SuspenseReader from "../suspense-reader.svelte";
</script>

<h1>boundary</h1>
<a href="/e2e/remote-query/start">start</a>
<svelte:boundary>
  <SuspenseReader />
  {#snippet failed(error)}
    <p data-testid="failed">{(error as App.Error).message}</p>
  {/snippet}
</svelte:boundary>
