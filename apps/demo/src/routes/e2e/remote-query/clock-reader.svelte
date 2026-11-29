<script lang="ts">
  import { useAtomRefresh, useAtomResult } from "effect-atom-svelte";

  import { clockAtom } from "./atoms.ts";
  import { describe } from "./describe.ts";

  const clock = await useAtomResult(clockAtom);
  const reconnect = useAtomRefresh(clockAtom);
</script>

<p data-testid="clock">{describe(clock.current)}</p>
<button onclick={reconnect}>reconnect</button>
