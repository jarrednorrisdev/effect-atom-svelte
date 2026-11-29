<!-- A slow query in a kept atom, for a navigation abandoned while it loads. -->
<script lang="ts">
  import { useAtomRefresh, useAtomResult } from "effect-atom-svelte";

  import { slowAtom } from "../atoms.ts";
  import { describe } from "../describe.ts";

  const slow = await useAtomResult(slowAtom);
  const refresh = useAtomRefresh(slowAtom);
</script>

<h1>slow</h1>
<a href="/e2e/remote-query/start">start</a>
<p data-testid="slow">{describe(slow.current)}</p>
<button onclick={refresh}>refresh</button>
