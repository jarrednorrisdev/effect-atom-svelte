<script lang="ts">
  import { useAtomResult, useAtomSuspense } from "../../src/index.ts";
  import {
    afterAwaitAtom,
    keptAtom,
    record,
    suspenseAtom,
  } from "./revalidate.ts";

  const kept = await useAtomResult(keptAtom);
  // Both called after the script's first await, when Svelte has stopped hydrating the DOM.
  const suspense = useAtomSuspense(suspenseAtom, { includeFailure: true });
  const afterAwait = await useAtomResult(afterAwaitAtom);
  const suspended = $derived(await suspense.current);

  $effect.pre(() => record("kept", kept.current));
  $effect.pre(() => record("after-await", afterAwait.current));
  $effect.pre(() => record("suspense", suspended));
</script>

<output
  >{kept.current._tag === "Success"
    ? kept.current.value
    : kept.current._tag}</output
>
<output
  >{afterAwait.current._tag === "Success"
    ? afterAwait.current.value
    : afterAwait.current._tag}</output
>
<output
  >{suspended._tag === "Success" ? suspended.value : suspended._tag}</output
>
