<!-- A HydrationBoundary around a child that awaits on the server. -->
<script lang="ts">
  import type { AtomRegistry, Hydration } from "effect/reactivity";

  import { HydrationBoundary, provideRegistry } from "../../src/index.ts";
  import AsyncRun from "./async-run.svelte";
  import MarkupRun from "./markup-run.svelte";

  interface Props {
    readonly setup: () => unknown;
    readonly registry: AtomRegistry.AtomRegistry;
    readonly state: Iterable<Hydration.DehydratedAtom> | undefined;
    /** Await the view in the markup straight away, rather than `setup` in the script first. */
    readonly markup?: boolean | undefined;
  }

  const { markup = false, registry, setup, state }: Props = $props();
  // svelte-ignore state_referenced_locally
  provideRegistry({ registry });
</script>

<HydrationBoundary {state}>
  {#if markup}
    <MarkupRun {setup} />
  {:else}
    <AsyncRun {setup} />
  {/if}
</HydrationBoundary>
