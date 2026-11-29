<!-- Mounts the example once the page is in the browser. This page is prerendered, and SvelteKit
     refuses to call a query while it prerenders, so here the example fetches getTodos in the
     browser. Not part of the shown code. -->
<script lang="ts">
  import { onMount } from "svelte";

  import LoadingBar from "#lib/docs/kit/loading-bar.svelte";

  import RemoteTodos from "./remote-todos.svelte";

  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

{#if mounted}
  <svelte:boundary>
    <RemoteTodos />
    {#snippet pending()}
      <LoadingBar label="Running getTodos" />
    {/snippet}
  </svelte:boundary>
{:else}
  <LoadingBar />
{/if}
