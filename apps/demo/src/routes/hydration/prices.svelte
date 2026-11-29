<script lang="ts">
  import { useAtomValue } from "effect-atom-svelte";
  import type { AsyncResult } from "effect/reactivity";

  import Origin from "#lib/docs/kit/origin.svelte";
  import Part from "#lib/docs/kit/part.svelte";
  import Parts from "#lib/docs/kit/parts.svelte";
  // What the server's HTML had in the same place.
  import ServerHtml from "#lib/docs/kit/server-html.svelte";
  import StateBadge from "#lib/docs/kit/state-badge.svelte";
  import { toneOf } from "#lib/docs/kit/tone.ts";

  import { pricesAtom, pricesRefreshedAtom } from "./prices.ts";

  // Plain reads: the values come from the HydrationBoundary around this component.
  const prices = useAtomValue(pricesAtom);
  const refreshed = useAtomValue(pricesRefreshedAtom);
</script>

{#snippet price(name: string, result: AsyncResult.AsyncResult<string, never>)}
  <Part code data-testid={name} label={name} tone={toneOf(result)}>
    <p class="m-0 flex flex-wrap items-center gap-2">
      <Origin
        data-testid="{name}-where"
        where={result._tag === "Success" ? result.value : undefined}
      />
      <StateBadge {result} />
    </p>
    <p class="mt-2 mb-0"><ServerHtml of="{name}-where" /></p>
  </Part>
{/snippet}

<Parts columns={2}>
  {@render price("pricesAtom", prices.current)}
  {@render price("pricesRefreshedAtom", refreshed.current)}
</Parts>
