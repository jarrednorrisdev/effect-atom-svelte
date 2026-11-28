<script lang="ts">
  import type { AsyncResult, Atom } from "effect/reactivity";

  import { useAtomResult } from "../../src/index.ts";

  const { atom }: { atom: Atom.Atom<AsyncResult.AsyncResult<string>> } =
    $props();
  // svelte-ignore state_referenced_locally
  const result = await useAtomResult(atom);
</script>

<output
  >{result.current._tag === "Success"
    ? result.current.value
    : result.current._tag}</output
>
