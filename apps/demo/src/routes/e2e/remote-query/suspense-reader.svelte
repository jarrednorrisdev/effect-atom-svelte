<script lang="ts">
  import { useAtomRefresh, useAtomSuspense } from "effect-atom-svelte";

  import { todosAtom } from "./atoms.ts";

  const todos = useAtomSuspense(todosAtom);
  const refresh = useAtomRefresh(todosAtom);
</script>

<p data-testid="suspense">{(await todos.current).join(", ")}</p>
<button onclick={refresh}>refresh</button>
