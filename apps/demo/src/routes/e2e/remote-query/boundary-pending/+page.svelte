<!-- With a pending snippet: the server renders it, and the browser fetches the query. -->
<script lang="ts">
  import SuspenseReader from "../suspense-reader.svelte";
</script>

<h1>boundary-pending</h1>
<a href="/e2e/remote-query/start">start</a>
<svelte:boundary>
  <SuspenseReader />
  {#snippet pending()}
    <p data-testid="pending">pending</p>
  {/snippet}
  {#snippet failed(error)}
    <p data-testid="failed">{(error as App.Error).message}</p>
  {/snippet}
</svelte:boundary>
