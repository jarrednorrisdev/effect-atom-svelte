<script lang="ts">
  import { useAtomValue } from "effect-atom-svelte";
  import type { AsyncResult, Atom } from "effect/reactivity";

  import { describe } from "../describe.ts";

  interface Props {
    readonly atom: Atom.Atom<
      AsyncResult.AsyncResult<readonly string[], App.Error>
    >;
    readonly name: string;
  }

  const { atom, name }: Props = $props();
  // svelte-ignore state_referenced_locally
  const result = useAtomValue(atom);
</script>

<p data-testid={name}>{describe(result.current)}</p>
